#!/usr/bin/env python3
"""Isolated per-account NDJSON stdio worker for 缪缪世家 (MuseHub).

Security & isolation invariants:
- Spawned with a sanitized, immutable environment for a SINGLE account / proxy.
- Never mutates os.environ at runtime and never writes cookies or proxy passwords to disk.
- Fail-closed proxy policy: when MUSEHUB_PROXY_MODE=custom, all HTTPS and WebSocket
  connections strictly use the assigned proxy and never fall back to direct network.
- chat.send is strictly single-shot (zero hidden retry) to avoid duplicate task execution.
- Sentinel approvals are NEVER auto-bypassed; they are surfaced transparently and only
  resolved on explicit user decision via `approvals.decide`.
"""

from __future__ import annotations

import base64
import concurrent.futures
import contextlib
import datetime
import hashlib
import json
import mimetypes
import os
import re
import struct
import sys
import threading
import time
import urllib.parse
import uuid
from typing import Any

try:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
    sys.stderr.reconfigure(encoding="utf-8", line_buffering=True)
except Exception:
    pass

from curl_cffi import requests as curl_rq
from curl_cffi.requests.exceptions import CurlError
import muse_cli.gateway as gw_mod
from muse_cli.cli import event_resources, fmt_event, is_commentary, is_reply

_STDOUT_LOCK = threading.Lock()
_GW_LOCK = threading.Lock()
_CACHED_GW: dict[str, Any] = {"key": None, "gw": None, "created": 0.0, "last_used": 0.0, "vm_id": None}
_SUB_ACTION_ID = "40c985ea28ddf1a46e03882544f090568fddef8571"
GW_MAX_AGE_SEC = 600.0
GW_IDLE_MAX_SEC = 45.0
POLL_INTERVAL_SEC = 1.5
MEDIA_SETTLE_SEC = 14.0
MAX_NOISE_CHUNK = 60_000
_HATCH_MARKER_RE = re.compile(r"\[\[?hatch_[a-zA-Z0-9_.:-]+\]?\]")

_VIDEO_PENDING_RE = re.compile(
    r"(generating|rendering|creating|making|working on).{0,32}(video|clip|image|animation)|"
    r"(正在生成|正在渲染|正在制作|开始生成|生成中).{0,20}(视频|画面|图片|短片)|"
    r"视频.{0,12}(生成中|稍候|很快|几分钟)",
    re.IGNORECASE,
)
_VIDEO_QUOTA_RE = re.compile(
    r"(video_daily_budget_exhausted|video limit for the last 7 days|weekly video generation limit|"
    r"reached your.{0,24}video.{0,16}limit|视频额度已用完|视频生成.{0,10}上限)",
    re.IGNORECASE,
)


def _emit(payload: dict[str, Any]) -> None:
    line = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    with _STDOUT_LOCK:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def _emit_progress(req_id: str, stage: str, message: str, extra: dict[str, Any] | None = None) -> None:
    evt: dict[str, Any] = {"type": "progress", "id": req_id, "stage": stage, "message": message}
    if extra:
        evt["data"] = extra
    _emit(evt)


def _proxy_config() -> tuple[str, dict[str, str] | None]:
    mode = os.environ.get("MUSEHUB_PROXY_MODE", "direct")
    url = os.environ.get("MUSEHUB_PROXY_URL", "").strip()
    if mode == "custom":
        if not url:
            raise RuntimeError("PROXY_MISSING: 账号配置为代理模式但未提供代理地址（已阻止回退直连）")
        return "custom", {"http": url, "https": url}
    return "direct", None


def _http_session() -> curl_rq.Session:
    mode, proxies = _proxy_config()
    sess = curl_rq.Session(impersonate="chrome")
    if mode == "custom" and proxies:
        sess.proxies = proxies
    else:
        sess.proxies = {}
    return sess


def _configure_gateway_http() -> None:
    mode, proxies = _proxy_config()

    def _request(method: str, url: str, **kwargs: Any):
        kwargs.setdefault("impersonate", "chrome")
        if mode == "custom":
            kwargs["proxies"] = proxies
        else:
            kwargs["proxies"] = {}
        return curl_rq.request(method, url, **kwargs)

    class _BoundRq:
        exceptions = curl_rq.exceptions

        @staticmethod
        def get(url: str, **kwargs: Any):
            return _request("GET", url, **kwargs)

        @staticmethod
        def post(url: str, **kwargs: Any):
            return _request("POST", url, **kwargs)

    gw_mod.rq = _BoundRq

    def _bound_connect_websocket(url: str, timeout: float, curl_options: dict | None = None):
        ws = gw_mod.WebSocket()
        kwargs: dict[str, Any] = {
            "impersonate": "chrome",
            "timeout": timeout,
            "verify": True,
        }
        opts = dict(curl_options or {})
        if mode == "custom" and proxies:
            kwargs["proxy"] = proxies["https"]
        else:
            kwargs["proxy"] = ""
        if opts:
            kwargs["curl_options"] = opts
        ws.connect(url, **kwargs)
        return ws

    gw_mod.connect_websocket = _bound_connect_websocket


def _enable_chunked_noise_send(gw: Any) -> Any:
    def _send_envelope(service_id: int, frame_bytes: bytes) -> None:
        outer = gw_mod.ServiceRequest(service=service_id, payload=frame_bytes).SerializeToString()
        chunks = [outer[i : i + MAX_NOISE_CHUNK] for i in range(0, len(outer), MAX_NOISE_CHUNK)] or [b""]
        chunk_id = struct.unpack("<q", os.urandom(8))[0]
        total = len(chunks)
        with gw._send_lock:
            for idx, part in enumerate(chunks):
                fr = gw_mod.NoiseTransportFrame(
                    chunk_id=chunk_id,
                    chunk_index=idx,
                    total_chunks=total,
                    payload=part,
                )
                gw.ws.send_bytes(bytes(gw.noise.encrypt(fr.SerializeToString())))

    gw._send_envelope = _send_envelope
    return gw


def _close_cached_gw() -> None:
    with _GW_LOCK:
        old = _CACHED_GW.get("gw")
        _CACHED_GW.update({"key": None, "gw": None, "created": 0.0, "last_used": 0.0, "vm_id": None})
    if old is not None:
        with contextlib.suppress(Exception):
            old.close()


def _touch_cached_gw() -> None:
    with _GW_LOCK:
        if _CACHED_GW.get("gw") is not None:
            _CACHED_GW["last_used"] = time.monotonic()


def _is_stale_socket_err(exc: Exception) -> bool:
    if isinstance(exc, (CurlError, BrokenPipeError, ConnectionResetError, EOFError)):
        return True
    lower = str(exc).lower()
    return any(
        k in lower
        for k in (
            "curl error 55",
            "curl error 56",
            "send error",
            "recv error",
            "connection reset",
            "broken pipe",
            "eof",
            "closed",
        )
    )


def _is_vm_sleeping_err(exc: Exception) -> bool:
    status = getattr(exc, "status", None)
    lower = str(exc).lower()
    return status in (502, 503, 504) or any(k in lower for k in ("unavailable", "retryable", "502", "503", "504"))


def _get_gateway(
    cookies: str,
    vm_id: str | None = None,
    force_fresh: bool = False,
    req_id: str | None = None,
    wake: bool = True,
    max_idle_sec: float | None = None,
) -> Any:
    key = hashlib.sha256(cookies.encode("utf-8")).hexdigest()[:24]
    idle_limit = GW_IDLE_MAX_SEC if max_idle_sec is None else max_idle_sec
    with _GW_LOCK:
        now = time.monotonic()
        gw = _CACHED_GW.get("gw")
        ws_closed = bool(gw and (getattr(getattr(gw, "ws", None), "closed", False)))
        idle_sec = now - _CACHED_GW.get("last_used", 0.0)
        if (
            not force_fresh
            and gw is not None
            and not ws_closed
            and _CACHED_GW.get("key") == key
            and (now - _CACHED_GW.get("created", 0.0)) < GW_MAX_AGE_SEC
            and idle_sec < idle_limit
        ):
            _CACHED_GW["last_used"] = now
            return gw

    _close_cached_gw()
    _configure_gateway_http()

    backoffs = (0, 6, 10, 12, 15) if wake else (0,)
    last_exc: Exception | None = None
    access_token: str | None = None
    resolved_vm = vm_id or None

    for attempt, delay in enumerate(backoffs):
        if delay > 0:
            if req_id:
                _emit_progress(req_id, "waking", f"个人云主机休眠中，正在自动唤醒（第 {attempt}/{len(backoffs) - 1} 次等待 {delay}s）…")
            if resolved_vm:
                with contextlib.suppress(Exception):
                    access_token = access_token or gw_mod.fetch_access_token(cookies)
                    gw_mod.wake_vm(cookies, access_token, resolved_vm, retry_count=attempt)
            time.sleep(delay)
        try:
            if not resolved_vm:
                info = gw_mod.fetch_session_info(cookies)
                resolved_vm = info.get("vm_id")
            access_token = access_token or gw_mod.fetch_access_token(cookies)
            new_gw = gw_mod.Gateway(cookies, vm_id=resolved_vm, access_token=access_token)
            _enable_chunked_noise_send(new_gw)
            now_ts = time.monotonic()
            with _GW_LOCK:
                _CACHED_GW.update({"key": key, "gw": new_gw, "created": now_ts, "last_used": now_ts, "vm_id": new_gw.vm_id})
            return new_gw
        except gw_mod.AuthError:
            raise
        except Exception as exc:
            last_exc = exc
            if not wake or not _is_vm_sleeping_err(exc) or attempt == len(backoffs) - 1:
                raise
            if attempt == 0 and resolved_vm:
                with contextlib.suppress(Exception):
                    access_token = access_token or gw_mod.fetch_access_token(cookies)
                    gw_mod.wake_vm(cookies, access_token, resolved_vm, retry_count=0)

    if last_exc:
        raise last_exc
    raise RuntimeError("无法连接 Meta Muse 个人 VM")


def _classify_error(exc: Exception) -> tuple[str, str]:
    raw = str(exc) or exc.__class__.__name__
    lower = raw.lower()
    if "PROXY_MISSING" in raw:
        return "PROXY_ERROR", raw
    if isinstance(exc, gw_mod.AuthError) or getattr(exc, "status", None) in (401, 403):
        if any(k in lower for k in ("502", "503", "504", "unavailable", "retryable")):
            return "VM_UNAVAILABLE", "Meta Muse 个人 VM 正在唤醒或暂不可用，请稍后重试"
        if "checkpointrequired" in lower or "checkpoint required" in lower or "checkpoint_required" in lower:
            return "CHECKPOINT_REQUIRED", "触发 Meta 安全复核（Checkpoint）——点「一键复活」在独立 Chrome 完成验证即可恢复"
        return "AUTH_EXPIRED", f"Muse 登录态已失效或 Cookie 被拒绝: {raw[:200]}"
    if isinstance(exc, gw_mod.GatewayError):
        status = getattr(exc, "status", None)
        if status in (502, 503, 504) or "unavailable" in lower:
            return "VM_UNAVAILABLE", "Meta Muse 个人 VM 休眠或重启中，请稍后重试"
        if status == 429:
            return "RATE_LIMITED", "Meta Muse 请求触发限频 (HTTP 429)，请稍后退避"
        return "GATEWAY_ERROR", f"Meta Muse 网关错误 (HTTP {status}): {raw[:200]}"
    if isinstance(exc, TimeoutError) or "timed out" in lower or "timeout" in lower:
        return "TIMEOUT", "连接或等待响应超时，请检查代理延迟或增大等待时间"
    if isinstance(exc, CurlError) or any(
        k in lower for k in ("proxy", "could not resolve", "connection refused", "connect", "ssl", "tls")
    ):
        return "PROXY_ERROR", f"代理或网络连接失败（Fail-Closed 未回退直连）: {gw_mod.error_text(exc)}"
    return "WORKER_ERROR", f"{exc.__class__.__name__}: {raw[:240]}"


def _clean_text(text: Any) -> str:
    return _HATCH_MARKER_RE.sub("", str(text or "")).strip()


def _extract_choices(ev: dict[str, Any]) -> list[dict[str, Any]]:
    payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
    rows: list[dict[str, Any]] = []
    for w in payload.get("widgets") or []:
        if not isinstance(w, dict) or w.get("kind") != "option":
            continue
        data = w.get("data") if isinstance(w.get("data"), dict) else {}
        opts = [o.strip() for o in (data.get("options") or []) if isinstance(o, str) and o.strip()]
        if not opts:
            continue
        state = w.get("state") if isinstance(w.get("state"), dict) else {}
        sdata = state.get("data") if isinstance(state.get("data"), dict) else {}
        picked = sdata.get("selectedText")
        rows.append({
            "id": w.get("widget_id") or "",
            "options": opts,
            "selected": picked if isinstance(picked, str) and picked else None,
        })
    return rows


def _has_secure_input(ev: dict[str, Any]) -> bool:
    payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
    for w in payload.get("widgets") or []:
        if not isinstance(w, dict):
            continue
        kind = str(w.get("kind") or "").lower()
        if any(k in kind for k in ("secret", "secure", "password", "credential", "login", "auth", "input")):
            if kind != "option":
                return True
    txt = str((fmt_event(ev) or {}).get("text") or "")
    return any(k in txt for k in ("安全输入卡", "安全输入框", "安全登录卡", "安全卡", "安全保险库", "secure input"))


# ---- Official Muse Subscription & Quota Fetcher ----

def _format_reset_ts(ts: Any) -> str:
    try:
        n = float(ts)
        if n > 1e12:
            n = n / 1000.0
        dt = datetime.datetime.fromtimestamp(n)
        return f"{dt.month}/{dt.day} 重置"
    except Exception:
        return ""


def _parse_subscription_rsc(body: str) -> dict[str, Any] | None:
    for line in body.splitlines():
        idx = line.find("{")
        if idx < 0:
            continue
        if "subscription" not in line and "percentUsed" not in line and "usage" not in line:
            continue
        try:
            obj = json.loads(line[idx:])
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        sub = obj.get("subscription") if isinstance(obj.get("subscription"), dict) else obj
        usage = sub.get("usage") if isinstance(sub.get("usage"), dict) else None
        if not usage:
            continue
        tier = sub.get("tier") if isinstance(sub.get("tier"), dict) else {}
        state = str(usage.get("state") or "METERED").upper()
        used_pct = usage.get("percentUsed")
        if used_pct is None:
            used_pct = usage.get("percent_used")
        used_int = int(round(float(used_pct))) if used_pct is not None else None
        rem_int = max(0, min(100, 100 - used_int)) if (used_int is not None and state != "UNLIMITED") else (100 if state == "UNLIMITED" else None)
        resets_at = usage.get("resetsAt") or usage.get("resets_at")
        return {
            "plan": tier.get("name") or sub.get("usageRowLabel") or sub.get("subscriptionType") or "Muse",
            "is_paid": bool(tier.get("isPaid")),
            "state": state,
            "used_percent": used_int,
            "remaining_percent": rem_int,
            "status": usage.get("quotaStatus") or usage.get("quota_status") or "",
            "resets_at": resets_at,
            "reset_label": _format_reset_ts(resets_at) if resets_at else "",
            "subtitle": sub.get("statusSubtitle") or "",
            "usage_label": sub.get("usageRowValueLabel") or (f"已用 {used_int}%" if used_int is not None else ""),
            "topup_balance": sub.get("topupBalance") or 0,
            "topup_total": sub.get("topupTotal") or 0,
            "topup_label": sub.get("topupRowValueLabel") or None,
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
    return None


def _discover_sub_action_id(sess: curl_rq.Session, cookies: str) -> str | None:
    headers = gw_mod._hatch_headers(cookies)
    try:
        html = sess.get("https://muse.ai/", headers=headers, timeout=15).text
    except Exception:
        return None
    scripts = sorted(set(re.findall(r'/(?:_next/)?static/[^"\']+\.js', html)))
    if not scripts:
        return None

    def _scan(p: str) -> str | None:
        try:
            js = sess.get("https://muse.ai" + p, headers=headers, timeout=8).text
            pos = js.find("fetchSubscriptionAction")
            if pos >= 0:
                chunk = js[max(0, pos - 280) : pos + 80]
                ids = re.findall(r'"([0-9a-f]{32,64})"', chunk)
                if ids:
                    return ids[-1]
        except Exception:
            pass
        return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(_scan, scripts[:140]):
            if res:
                return res
    return None


def _fetch_muse_quota(cookies: str) -> dict[str, Any] | None:
    global _SUB_ACTION_ID
    sess = _http_session()
    try:
        def _post(action_id: str) -> tuple[int, dict[str, Any] | None]:
            h = gw_mod._hatch_headers(cookies)
            h["Accept"] = "text/x-component"
            h["Content-Type"] = "text/plain;charset=UTF-8"
            h["next-action"] = action_id
            r = sess.post("https://muse.ai/", headers=h, data='[{"includeAgreement":true}]', timeout=15)
            if r.status_code != 200:
                return r.status_code, None
            return 200, _parse_subscription_rsc(r.text)

        st, parsed = _post(_SUB_ACTION_ID)
        if parsed:
            return parsed
        if st in (400, 404, 409):
            fresh = _discover_sub_action_id(sess, cookies)
            if fresh and fresh != _SUB_ACTION_ID:
                _SUB_ACTION_ID = fresh
                _, parsed2 = _post(fresh)
                return parsed2
        return None
    finally:
        sess.close()


# ---- Sentinel Approvals Normalization ----

def _normalize_approvals(raw: Any) -> list[dict[str, Any]]:
    items: list[Any] = []
    if isinstance(raw, list):
        items = raw
    elif isinstance(raw, dict):
        for key in ("pending", "pending_approvals", "approvals", "items", "requests"):
            if isinstance(raw.get(key), list):
                items = raw[key]
                break
    out: list[dict[str, Any]] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        aid = str(it.get("approval_id") or it.get("id") or "").strip()
        if not aid:
            continue
        status = str(it.get("status") or "pending").lower()
        if status in ("approved", "allowed", "denied", "rejected", "expired", "resolved", "cancelled"):
            continue
        req_obj = it.get("request") if isinstance(it.get("request"), dict) else {}
        raw_path = str(it.get("path") or req_obj.get("path") or "")
        target_match = re.search(r"[?&]target=([^&\s]+)", raw_path)
        target_url = target_match.group(1) if target_match else ""
        if not target_url:
            reason_str = str(it.get("reason") or "")
            url_m = re.search(r"https?://[^\s`\"'<>]+", reason_str)
            if url_m:
                target_url = url_m.group(0)

        dest = (
            target_url
            or it.get("destination_domain")
            or it.get("domain")
            or req_obj.get("destination_domain")
            or req_obj.get("url")
            or (it.get("host") if it.get("host") not in ("browser", "daemon", "") else "")
            or req_obj.get("host")
            or ""
        )
        display_name = str(it.get("display_name") or "").strip()
        action_desc = str(it.get("action_description") or "").strip()
        title = (
            (f"[{display_name}] {action_desc}" if display_name and action_desc else "")
            or action_desc
            or it.get("title")
            or it.get("summary")
            or it.get("action_summary")
            or req_obj.get("title")
            or req_obj.get("summary")
            or (f"访问 {dest}" if dest else "请求执行云电脑 / 外部操作")
        )
        detail = (
            it.get("reason")
            or it.get("description")
            or it.get("command")
            or raw_path
            or req_obj.get("command")
            or req_obj.get("url")
            or req_obj.get("method")
            or ""
        )
        raw_opts = it.get("decision_options")
        decision_options = (
            [str(o) for o in raw_opts if isinstance(o, str)]
            if isinstance(raw_opts, list) and raw_opts
            else ["allow_once", "deny"]
        )
        msg_rev = it.get("message_revision") if "message_revision" in it else it.get("revision")
        allow_always_scope = it.get("allow_always_scope") or it.get("always_scope")
        if not allow_always_scope and "allow_always" in decision_options:
            allow_always_scope = "destination_domain"
        out.append({
            "approval_id": aid,
            "title": str(title)[:180],
            "detail": str(detail)[:400],
            "domain": str(dest)[:200],
            "action_type": str(it.get("method") or it.get("matched_policy") or it.get("kind") or it.get("type") or "egress"),
            "decision_options": decision_options,
            "session_id": it.get("session_id") or it.get("thread_id") or None,
            "message_revision": msg_rev,
            "allow_always_scope": allow_always_scope,
            "created_at_ms": it.get("requested_at_ms") or it.get("created_at_ms") or it.get("timestamp_ms") or None,
            "expires_at_ms": it.get("request_expires_at_ms") or None,
        })
    return out


def _extract_presentation_signals(evs: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """Extract structured credentials_vault (Secure Input Cards) and latest cloud browser activity from delta.presentation events."""
    cards_by_auth: dict[str, dict[str, Any]] = {}
    cards_order: list[str] = []
    browser_state: dict[str, Any] | None = None

    for ev in sorted(evs or [], key=lambda x: int(x.get("seq") or 0)):
        if ev.get("event_name") != "delta.presentation":
            continue
        payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        if not data:
            continue

        if data.get("type") == "credentials_vault":
            inner = data.get("data") if isinstance(data.get("data"), dict) else {}
            auth_id = str(inner.get("capture_authorization") or f"seq_{ev.get('seq') or 0}")
            card = {
                "id": auth_id,
                "seq": int(ev.get("seq") or 0),
                "title": str(data.get("title") or "安全输入卡"),
                "subtitle": str(data.get("subtitle") or "").replace("\u2068", "").replace("\u2069", "").strip(),
                "page_url": str(inner.get("page_url") or ""),
                "capture_url": str(inner.get("url") or ""),
                "username_label": str(inner.get("username_label") or ""),
                "password_label": str(inner.get("password_label") or ""),
                "verification_code_label": str(inner.get("verification_code_label") or ""),
                "capture_kind": str(inner.get("capture") or ("verification_code" if inner.get("verification_code_label") else "sign_in")),
            }
            if auth_id not in cards_by_auth:
                cards_order.append(auth_id)
            cards_by_auth[auth_id] = card

        elif data.get("browser_task_id") or data.get("current_site") or data.get("latest_action_id"):
            site = data.get("current_site") if isinstance(data.get("current_site"), dict) else {}
            browser_state = {
                "seq": int(ev.get("seq") or 0),
                "browser_task_id": str(data.get("browser_task_id") or ""),
                "latest_action_id": str(data.get("latest_action_id") or data.get("activity_action_id") or ""),
                "activity_title": str(data.get("activity_title") or ""),
                "display_state": str(data.get("display_state") or data.get("display_status") or ""),
                "control_owner": str(data.get("control_owner") or ""),
                "site_domain": str(site.get("domain") or ""),
                "site_title": str(site.get("page_title") or ""),
                "site_url": str(site.get("url") or ""),
            }

    return [cards_by_auth[k] for k in cards_order], browser_state


# ---- Media Sniffing & Downloads ----

def _sniff_ext(data: bytes, path_hint: str) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return ".mp4"
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return ".webm"
    _, ext = os.path.splitext(urllib.parse.unquote(path_hint.split("?", 1)[0]))
    return ext if ext and len(ext) <= 8 else ".bin"


def _kind_from_mime_or_ext(mime: str | None, ext: str) -> str:
    m = (mime or "").lower()
    e = ext.lower()
    if m.startswith("image/") or e in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
        return "image"
    if m.startswith("video/") or e in (".mp4", ".webm", ".mov"):
        return "video"
    if m.startswith("audio/") or e in (".mp3", ".wav", ".ogg", ".m4a"):
        return "audio"
    return "file"


def _download_resources(gw: Any, resources: list[dict[str, Any]], media_dir: str) -> list[dict[str, Any]]:
    if not resources:
        return []
    os.makedirs(media_dir, exist_ok=True)
    saved = []
    seen_paths: set[str] = set()
    for idx, res in enumerate(resources):
        ref = res.get("path") or (res.get("variants") or {}).get("original")
        if not ref or ref in seen_paths:
            continue
        seen_paths.add(ref)
        try:
            data = gw.download_file(res, timeout=240)
            base = os.path.basename(urllib.parse.unquote(ref.split("?", 1)[0]).rstrip("/"))
            base = re.sub(r'[<>:"\\|?*\x00-\x1f/]', "_", base) or f"artifact_{idx + 1}"
            ext = _sniff_ext(data, base)
            if not os.path.splitext(base)[1]:
                base = base + ext
            unique_name = f"{int(time.time())}_{idx + 1}_{base}"
            dest = os.path.join(media_dir, unique_name)
            with open(dest, "wb") as fh:
                fh.write(data)
            mime = res.get("mime") or mimetypes.guess_type(dest)[0] or "application/octet-stream"
            saved.append({
                "path": ref,
                "filename": unique_name,
                "local_path": os.path.abspath(dest),
                "bytes": len(data),
                "mime": mime,
                "kind": _kind_from_mime_or_ext(mime, ext),
            })
        except Exception as exc:
            saved.append({
                "path": ref,
                "error": gw_mod.error_text(exc),
                "kind": res.get("kind") or "file",
            })
    return saved


# ---- RPC Handlers ----

_DATACENTER_ORG_RE = re.compile(
    r"\b(amazon|aws|google cloud|google llc|digitalocean|vultr|linode|akamai connected|hetzner|ovh|"
    r"alibaba|aliyun|tencent|zenlayer|cogent|choopa|datacamp|m247|leaseweb|cloudflare|oracle|microsoft|azure|"
    r"contabo|hostinger|racknerd|cloudcone|bandwagon|dmit|sharktech|quadranet|colocrossing|psychz|misaka|"
    r"xtom|kirino|cdn77|fly\.io|scaleway|upcloud|kamatera|gcore|datacenter|hosting|server|cloud|vps)\b",
    re.IGNORECASE,
)


def _handle_proxy_check(_params: dict[str, Any]) -> dict[str, Any]:
    mode, _ = _proxy_config()
    sess = _http_session()
    started = time.monotonic()
    ip_info: dict[str, Any] = {}
    last_err = None

    # 1. Primary accurate geo + timezone + org over HTTPS (ipinfo.io)
    try:
        r = sess.get("https://ipinfo.io/json", timeout=12)
        if r.status_code == 200:
            d = r.json()
            if d.get("ip"):
                region_parts = [d.get("country"), d.get("city")]
                ip_info = {
                    "exit_ip": d.get("ip"),
                    "exit_region": " ".join(p for p in region_parts if p),
                    "exit_timezone": d.get("timezone") or "",
                    "isp_org": str(d.get("org") or "").strip(),
                    "latency_ms": int((time.monotonic() - started) * 1000),
                    "proxy_mode": mode,
                }
    except Exception as exc:
        last_err = exc

    # 2. HTTPS IP purity / risk signal (api.ipquery.io: is_datacenter / is_vpn / is_proxy / is_mobile / risk_score)
    risk_data: dict[str, Any] = {}
    try:
        r2 = sess.get("https://api.ipquery.io/?format=json", timeout=10)
        if r2.status_code == 200:
            d2 = r2.json()
            if isinstance(d2, dict):
                risk_data = d2.get("risk") if isinstance(d2.get("risk"), dict) else {}
                isp2 = d2.get("isp") if isinstance(d2.get("isp"), dict) else {}
                loc2 = d2.get("location") if isinstance(d2.get("location"), dict) else {}
                if not ip_info.get("exit_ip") and d2.get("ip"):
                    region_parts = [loc2.get("country_code"), loc2.get("city")]
                    ip_info = {
                        "exit_ip": d2.get("ip"),
                        "exit_region": " ".join(p for p in region_parts if p) or loc2.get("country") or "",
                        "exit_timezone": loc2.get("timezone") or "",
                        "isp_org": str(isp2.get("org") or isp2.get("isp") or "").strip(),
                        "latency_ms": int((time.monotonic() - started) * 1000),
                        "proxy_mode": mode,
                    }
                else:
                    if not ip_info.get("isp_org"):
                        ip_info["isp_org"] = str(isp2.get("org") or isp2.get("isp") or "").strip()
                    if not ip_info.get("exit_timezone"):
                        ip_info["exit_timezone"] = loc2.get("timezone") or ""
    except Exception as exc:
        last_err = last_err or exc

    # 3. Fallback lightweight IP-only probes if both rich endpoints failed
    if not ip_info.get("exit_ip"):
        for url, kind in [
            ("https://ipwho.is/", "ipwhois"),
            ("https://api.ipify.org?format=json", "ipify"),
            ("https://ifconfig.me/ip", "ifconfig"),
        ]:
            try:
                r = sess.get(url, timeout=12)
                if r.status_code == 200:
                    latency_ms = int((time.monotonic() - started) * 1000)
                    if kind == "ipwhois":
                        d = r.json()
                        if d.get("ip"):
                            region_parts = [d.get("country_code"), d.get("city")]
                            tz_obj = d.get("timezone") if isinstance(d.get("timezone"), dict) else {}
                            conn_obj = d.get("connection") if isinstance(d.get("connection"), dict) else {}
                            ip_info = {
                                "exit_ip": d.get("ip"),
                                "exit_region": " ".join(p for p in region_parts if p) or d.get("country") or "",
                                "exit_timezone": tz_obj.get("id") or "",
                                "isp_org": str(conn_obj.get("org") or conn_obj.get("isp") or "").strip(),
                                "latency_ms": latency_ms,
                                "proxy_mode": mode,
                            }
                            break
                    elif kind == "ipify":
                        d = r.json()
                        if d.get("ip"):
                            ip_info = {"exit_ip": d["ip"], "exit_region": "", "exit_timezone": "", "isp_org": "", "latency_ms": latency_ms, "proxy_mode": mode}
                            break
                    else:
                        ip = r.text.strip()
                        if ip and len(ip) < 64:
                            ip_info = {"exit_ip": ip, "exit_region": "", "exit_timezone": "", "isp_org": "", "latency_ms": latency_ms, "proxy_mode": mode}
                            break
            except Exception as exc:
                last_err = exc
                continue
    sess.close()
    if not ip_info:
        raise RuntimeError(f"出口 IP 探测失败: {gw_mod.error_text(last_err) if last_err else 'unreachable'}")

    # Classify IP purity: mobile / datacenter / residential / unknown
    isp_org = str(ip_info.get("isp_org") or "")
    risk_score = risk_data.get("risk_score")
    is_mobile = bool(risk_data.get("is_mobile"))
    is_dc = bool(
        risk_data.get("is_datacenter")
        or risk_data.get("is_vpn")
        or risk_data.get("is_proxy")
        or risk_data.get("is_tor")
        or (isinstance(risk_score, (int, float)) and risk_score >= 60)
        or (isp_org and _DATACENTER_ORG_RE.search(isp_org))
    )
    if is_mobile:
        ip_type = "mobile"
    elif is_dc:
        ip_type = "datacenter"
    elif risk_data or isp_org:
        ip_type = "residential"
    else:
        ip_type = "unknown"

    ip_info["ip_type"] = ip_type
    ip_info["risk_score"] = int(risk_score) if isinstance(risk_score, (int, float)) else None
    return ip_info


def _handle_quota_check(params: dict[str, Any]) -> dict[str, Any]:
    quota = _fetch_muse_quota(params["cookies"])
    return {"quota": quota}


def _handle_auth_check(params: dict[str, Any]) -> dict[str, Any]:
    cookies = params["cookies"]
    vm_id = params.get("vm_id") or None
    _configure_gateway_http()
    sess = _http_session()
    headers = gw_mod._hatch_headers(cookies)
    try:
        r_auth = sess.post("https://muse.ai/api/auth/check", headers=headers, data=b"", timeout=20)
        if r_auth.status_code != 200:
            raise gw_mod.AuthError(f"auth/check -> HTTP {r_auth.status_code} {r_auth.text[:240]}")
        auth_data = r_auth.json()
        access_token = auth_data.get("access_token")
        if not access_token:
            raise gw_mod.AuthError("auth/check 未返回 access_token")

        user = auth_data.get("user") if isinstance(auth_data.get("user"), dict) else {}
        muse_email = auth_data.get("email") or user.get("email") or None
        muse_name = auth_data.get("name") or user.get("name") or user.get("display_name") or None

        r_sess = sess.get("https://muse.ai/api/session", headers=headers, timeout=20)
        sess_data = r_sess.json() if r_sess.status_code == 200 else {}
        discovered_vm = sess_data.get("vm_id") or vm_id
    finally:
        sess.close()

    quota = None
    with contextlib.suppress(Exception):
        quota = _fetch_muse_quota(cookies)

    vm_healthy = False
    sessions_count = 0
    pending_approvals_count = 0
    if discovered_vm:
        gw = _get_gateway(cookies, vm_id=discovered_vm)
        try:
            health = gw.call_json("vm.health", body={}, timeout=15)
            vm_healthy = bool(health is not None)
        except Exception:
            vm_healthy = False
        try:
            s_list = gw.call_json("sessions.list", body={}, timeout=15)
            sessions_count = len([s for s in s_list.get("sessions", []) if not s.get("archived")])
        except Exception:
            pass
        try:
            raw_ap = gw.call_json("egress.approvals", body={}, timeout=10)
            pending_approvals_count = len(_normalize_approvals(raw_ap))
        except Exception:
            pass
        if not muse_name:
            try:
                cfg = gw.call_json("config.get", body={}, timeout=10)
                if isinstance(cfg, dict):
                    muse_name = cfg.get("assistant_name") or cfg.get("name") or muse_name
            except Exception:
                pass

    return {
        "authenticated": True,
        "vm_id": discovered_vm,
        "vm_healthy": vm_healthy,
        "muse_email": muse_email,
        "muse_name": muse_name,
        "sessions_count": sessions_count,
        "pending_approvals_count": pending_approvals_count,
        "quota": quota,
    }


def _handle_sessions_list(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    raw = gw.call_json("sessions.list", body={}, timeout=15)
    sessions = [
        {
            "session_id": s.get("session_id") or s.get("id"),
            "title": s.get("title") or ("主对话" if not s.get("is_thread") else "未命名会话"),
            "is_thread": bool(s.get("is_thread")),
            "archived": bool(s.get("archived")),
            "updated_at_ms": s.get("updated_at_ms"),
        }
        for s in raw.get("sessions", [])
        if not s.get("archived")
    ]
    return {"sessions": sessions, "vm_id": gw.vm_id}


def _handle_session_start(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    title = (params.get("title") or "").strip()
    started = gw.call_json(
        "session.start",
        body={"method": "/api/session/start", "params": {"origin": "fresh", "lifecycle": "persistent"}},
        timeout=20,
    )
    session_id = started.get("session_id") or started.get("id")
    if session_id and title:
        with contextlib.suppress(Exception):
            gw.call_json("session.rename", body={"session_id": session_id, "title": title[:80]}, timeout=10)
    return {"session_id": session_id, "title": title or "新对话", "vm_id": gw.vm_id}


def _handle_chat_history(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    body: dict[str, Any] = {"limit": int(params.get("limit", 30))}
    if params.get("session_id"):
        body["session_id"] = params["session_id"]
    raw = gw.call_json("chat.history", body=body, timeout=20)
    events = sorted(raw.get("chat_events", []), key=lambda e: e.get("seq", 0))
    messages = []
    for ev in events:
        ename = ev.get("event_name", "")
        res = event_resources(ev)
        if ename in ("message.user", "message.assistant"):
            f = fmt_event(ev)
            messages.append({
                "seq": f.get("seq"),
                "role": "user" if ename == "message.user" else "assistant",
                "text": _clean_text(f.get("text")),
                "commentary": is_commentary(ev),
                "choices": _extract_choices(ev) if ename == "message.assistant" else [],
                "has_secure_input": _has_secure_input(ev) if ename == "message.assistant" else False,
                "resources": res,
            })
        elif res:
            messages.append({
                "seq": ev.get("seq"),
                "role": "assistant",
                "text": _clean_text((ev.get("payload") or {}).get("display_text")),
                "commentary": False,
                "resources": res,
            })
    return {"messages": messages, "vm_id": gw.vm_id}


_EXTRA_MIME_MAP = {
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".json": "application/json",
    ".yaml": "text/yaml",
    ".yml": "text/yaml",
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".zip": "application/zip",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def _guess_mime(filename: str, fallback: str = "") -> str:
    if fallback and fallback != "application/octet-stream":
        return fallback
    ext = os.path.splitext(filename or "")[1].lower()
    if ext in _EXTRA_MIME_MAP:
        return _EXTRA_MIME_MAP[ext]
    return mimetypes.guess_type(filename or "")[0] or "application/octet-stream"


def _upload_attachments(gw: Any, attachments: list[dict[str, Any]]) -> list[dict[str, Any]]:
    uploaded: list[dict[str, Any]] = []
    for idx, att in enumerate(attachments or []):
        local_path = att.get("local_path")
        if not local_path or not os.path.isfile(local_path):
            continue
        orig_name = os.path.basename(att.get("filename") or local_path)
        ext = os.path.splitext(orig_name)[1].lower()
        stem_ascii = re.sub(r"[^a-zA-Z0-9._-]", "_", os.path.splitext(orig_name)[0]).strip("_")[:40] or "file"
        target = f"workspace/user/files/{int(time.time())}_{idx}_{stem_ascii}{ext}"
        with open(local_path, "rb") as fh:
            raw = fh.read()
        chunk_sz = 384 * 1024
        rel_path = target.lstrip("/")
        if len(raw) == 0:
            gw.call_json(
                "fs.write",
                body={
                    "path": rel_path,
                    "data_base64": "",
                    "overwrite": True,
                    "append": False,
                    "create_parent": True,
                },
                timeout=30,
            )
        else:
            for offset in range(0, len(raw), chunk_sz):
                part = raw[offset : offset + chunk_sz]
                is_first = offset == 0
                gw.call_json(
                    "fs.write",
                    body={
                        "path": rel_path,
                        "data_base64": base64.b64encode(part).decode("ascii"),
                        "overwrite": is_first,
                        "append": not is_first,
                        "create_parent": is_first,
                    },
                    timeout=35,
                )
        _touch_cached_gw()
        mime = _guess_mime(orig_name, str(att.get("mime") or ""))
        uploaded.append({
            "path": rel_path,
            "mime": mime,
            "filename": orig_name,
            "bytes": len(raw),
        })
    return uploaded


def _handle_chat_send(req_id: str, params: dict[str, Any]) -> dict[str, Any]:
    cookies = params["cookies"]
    vm_id = params.get("vm_id") or None
    node_id = params.get("node_id") or uuid.uuid4().hex[:16]
    prompt = str(params.get("prompt") or "").strip()
    attachments = params.get("attachments") or []
    if not prompt and not attachments:
        raise ValueError("提示词和附件不能同时为空")
    if not prompt and attachments:
        prompt = "请先完整阅读并理解我上传的附件内容，并告诉我你收到了什么以及核心要点。"

    session_id = params.get("session_id") or None
    use_isolated_thread = bool(params.get("use_isolated_thread", False))
    thread_title = params.get("thread_title") or "缪缪世家任务"
    expect_media = bool(params.get("expect_media", False))
    wait_seconds = max(15, min(900, int(params.get("wait_seconds", 480 if expect_media else 240))))
    download_media = bool(params.get("download_media", True))
    media_dir = params.get("media_dir") or ""

    # Transparent stale-socket recovery ONLY before the irreversible chat.stream submission:
    # chat.history exercises the live socket right before chat.stream, so we NEVER retry chat.stream itself.
    gw = None
    stream_sid = None
    baseline = 0
    scope: dict[str, Any] = {}
    items: list[dict[str, Any]] = []
    for send_attempt in range(2):
        force_fresh = send_attempt > 0
        if force_fresh:
            _emit_progress(req_id, "reconnecting", "检测到连接已闲置断开，正在自动重连云主机…")
        else:
            _emit_progress(req_id, "connecting", "正在连接 Meta Muse 个人 VM…")
        gw = _get_gateway(cookies, vm_id=vm_id, force_fresh=force_fresh, req_id=req_id)

        try:
            if use_isolated_thread and not session_id:
                _emit_progress(req_id, "session", "正在创建隔离旁聊会话…")
                created = _handle_session_start({"cookies": cookies, "vm_id": gw.vm_id, "title": thread_title})
                session_id = created.get("session_id")
                _touch_cached_gw()

            scope = {"session_id": session_id} if session_id else {}

            items = []
            if attachments:
                _emit_progress(req_id, "uploading", f"正在上传 {len(attachments)} 个文件/附件到云主机…")
                uploaded = _upload_attachments(gw, attachments)
                for u in uploaded:
                    items.append({
                        "type": "file_ref",
                        "path": u["path"],
                        "mime_type": u["mime"],
                        "filename": u["filename"],
                        "bytes_len": u["bytes"],
                    })
            items.append({"type": "text", "text": prompt})

            hist = gw.call_json("chat.history", body={"limit": 3, **scope}, timeout=20)
            baseline = max((e.get("seq") or 0 for e in hist.get("chat_events", [])), default=0)
            break
        except Exception as exc:
            if send_attempt == 0 and (_is_stale_socket_err(exc) or _is_vm_sleeping_err(exc)):
                _close_cached_gw()
                continue
            raise

    # Single-shot submission: NEVER automatically re-send chat.stream if the ACK drops
    body = {"items": items, "node_id": node_id, "capabilities": {}, **scope}
    _emit_progress(req_id, "sending", "正在提交任务到云主机…", {"session_id": session_id})
    ack = gw.call_json("chat.stream", body=body, timeout=25)
    stream_sid = (ack or {}).get("message_id") or (ack or {}).get("session_id") or session_id
    _touch_cached_gw()
    _emit_progress(req_id, "dispatched", "任务已送达，等待回复…", {"session_id": session_id})

    deadline = time.monotonic() + wait_seconds
    commentary_log: list[str] = []
    seen_commentary_seqs: set[int] = set()
    reply_ev: dict[str, Any] | None = None
    reply_raw_ev: dict[str, Any] | None = None
    last_approval_check = time.monotonic()
    notified_approval_ids: set[str] = set()

    while time.monotonic() < deadline and reply_ev is None:
        time.sleep(POLL_INTERVAL_SEC)
        try:
            h = gw.call_json("chat.history", body={"limit": 15, **scope}, timeout=20)
        except gw_mod.AuthError:
            raise
        except gw_mod.GatewayError:
            continue
        except Exception:
            with contextlib.suppress(Exception):
                gw = _get_gateway(cookies, vm_id=gw.vm_id, force_fresh=True)
            continue

        evs = sorted(h.get("chat_events", []), key=lambda e: e.get("seq", 0))
        for ev in evs:
            seq = ev.get("seq") or 0
            if seq <= baseline:
                continue
            if ev.get("event_name") == "message.assistant" and is_commentary(ev) and seq not in seen_commentary_seqs:
                txt = _clean_text(fmt_event(ev).get("text"))
                if txt:
                    seen_commentary_seqs.add(seq)
                    commentary_log.append(txt)
                    _emit_progress(req_id, "thinking", txt[:180], {"seq": seq})
            if is_reply(ev, baseline):
                reply_ev = fmt_event(ev)
                reply_raw_ev = ev
                break

        # Periodically check if this VM paused waiting for a Sentinel approval
        if reply_ev is None and time.monotonic() - last_approval_check >= 8.0:
            last_approval_check = time.monotonic()
            with contextlib.suppress(Exception):
                raw_ap = gw.call_json("egress.approvals", body={}, timeout=8)
                pending = _normalize_approvals(raw_ap)
                for ap in pending:
                    if ap["approval_id"] not in notified_approval_ids:
                        notified_approval_ids.add(ap["approval_id"])
                        _emit_progress(
                            req_id,
                            "approval_needed",
                            f"等待你批准云电脑操作：{ap['title']}（请到「人工介入」一键放行）",
                            {"approval": ap},
                        )

    if reply_ev is None:
        raise TimeoutError(f"等待 {wait_seconds}s 内未收到最终回复（消息已送达，可稍后查看历史）")

    reply_text = _clean_text(reply_ev.get("text"))
    reply_choices = _extract_choices(reply_raw_ev) if reply_raw_ev else []
    has_secure_input = _has_secure_input(reply_raw_ev) if reply_raw_ev else False
    pending_inputs: list[dict[str, Any]] = []
    browser_state: dict[str, Any] | None = None
    max_seen_seq = reply_ev.get("seq") or baseline
    video_quota_exhausted = bool(_VIDEO_QUOTA_RE.search(reply_text))
    downloaded_media: list[dict[str, Any]] = []

    if download_media and media_dir and not video_quota_exhausted:
        # In video/image mode (or when reply explicitly says rendering/generating), wait longer for media cards!
        needs_media_wait = expect_media or bool(_VIDEO_PENDING_RE.search(reply_text))
        last_seq = max_seen_seq
        quiet_since = time.monotonic()
        settle_window = 240.0 if needs_media_wait else MEDIA_SETTLE_SEC
        settle_until = min(deadline, time.monotonic() + settle_window)
        saw_media = False

        if needs_media_wait:
            _emit_progress(req_id, "media", "等待图片/视频渲染成品卡片落盘…")

        while time.monotonic() < settle_until:
            time.sleep(2.5 if needs_media_wait else POLL_INTERVAL_SEC)
            try:
                h = gw.call_json("chat.history", body={"limit": 30, **scope}, timeout=15)
            except Exception:
                break
            evs = h.get("chat_events", [])
            newer = [e for e in evs if (e.get("seq") or 0) > baseline]
            res_now = []
            for e in newer:
                res_now.extend(event_resources(e))
            max_seq = max((e.get("seq") or 0 for e in evs), default=last_seq)
            if max_seq > max_seen_seq:
                max_seen_seq = max_seq

            if res_now and not saw_media:
                saw_media = True
                quiet_since = time.monotonic()
                settle_until = min(deadline, time.monotonic() + 8.0)
                _emit_progress(req_id, "media", f"已捕获 {len(res_now)} 个媒体资源，准备下载…")
            elif max_seq > last_seq:
                last_seq = max_seq
                quiet_since = time.monotonic()
                # Check if a later assistant message delivered the final video/image text, choices, or quota limit
                for e in sorted(newer, key=lambda x: x.get("seq") or 0):
                    if is_reply(e, reply_ev.get("seq") or baseline):
                        extra_txt = _clean_text(fmt_event(e).get("text"))
                        if extra_txt and extra_txt not in reply_text:
                            reply_text = f"{reply_text}\n\n{extra_txt}"
                        extra_choices = _extract_choices(e)
                        if extra_choices:
                            reply_choices = extra_choices
                        if _has_secure_input(e):
                            has_secure_input = True
                        if _VIDEO_QUOTA_RE.search(extra_txt):
                            video_quota_exhausted = True
                if video_quota_exhausted:
                    break
            elif saw_media and time.monotonic() - quiet_since >= 4.0:
                break
            elif not needs_media_wait and time.monotonic() - quiet_since >= 4.0:
                break

    # Always run final history scan so Secure Input Cards, browser state, and trailing choices
    # are captured even when download_media is disabled.
    try:
        h = gw.call_json("chat.history", body={"limit": 35, **scope}, timeout=20)
        all_evs = sorted(h.get("chat_events", []), key=lambda x: x.get("seq") or 0)
        newer_evs = [ev for ev in all_evs if (ev.get("seq") or 0) > baseline]
        p_inputs, b_state = _extract_presentation_signals(newer_evs)
        if p_inputs:
            pending_inputs = p_inputs
            has_secure_input = True
        if b_state:
            browser_state = b_state
        resources: list[dict[str, Any]] = []
        for ev in all_evs:
            seq = ev.get("seq") or 0
            if seq > max_seen_seq:
                max_seen_seq = seq
            if seq > baseline:
                resources.extend(event_resources(ev))
                if ev.get("event_name") == "message.assistant" and not is_commentary(ev):
                    c = _extract_choices(ev)
                    if c:
                        reply_choices = c
                    if _has_secure_input(ev):
                        has_secure_input = True
        if download_media and media_dir and not video_quota_exhausted and resources:
            _emit_progress(req_id, "downloading", f"正在下载 {len(resources)} 个成品文件到本地…")
            downloaded_media = _download_resources(gw, resources, media_dir)
    except Exception:
        pass

    return {
        "sent": True,
        "stream_id": stream_sid,
        "vm_id": gw.vm_id,
        "session_id": session_id,
        "reply_seq": reply_ev.get("seq"),
        "max_seq": max_seen_seq,
        "reply_text": reply_text,
        "choices": reply_choices,
        "has_secure_input": has_secure_input,
        "pending_inputs": pending_inputs,
        "browser_state": browser_state,
        "commentary": commentary_log,
        "media": downloaded_media,
        "video_quota_exhausted": video_quota_exhausted,
    }


def _handle_chat_sync_latest(params: dict[str, Any]) -> dict[str, Any]:
    """Pull background async assistant push messages, option widgets, Secure Input Cards, browser state, and newly produced media."""
    session_id = params.get("session_id") or None
    after_seq = int(params.get("after_seq") or 0)
    wake = bool(params.get("wake", False))
    download_media = bool(params.get("download_media", True))
    media_dir = params.get("media_dir") or ""
    try:
        gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"), wake=wake)
    except Exception as exc:
        if not wake and _is_vm_sleeping_err(exc):
            return {"vm_sleeping": True, "new_messages": [], "choices": [], "pending_inputs": [], "browser_state": None, "media": [], "max_seq": after_seq}
        raise

    body: dict[str, Any] = {"limit": 45}
    if session_id:
        body["session_id"] = session_id
    raw = gw.call_json("chat.history", body=body, timeout=20)
    _touch_cached_gw()

    evs = sorted(raw.get("chat_events", []), key=lambda e: e.get("seq", 0))
    newer_evs = [e for e in evs if int(e.get("seq") or 0) > after_seq]
    pending_inputs, browser_state = _extract_presentation_signals(newer_evs if after_seq > 0 else evs)
    max_seq = after_seq
    new_messages: list[dict[str, Any]] = []
    commentary: list[str] = []
    latest_choices: list[dict[str, Any]] = []
    has_secure_input = bool(pending_inputs)
    resources: list[dict[str, Any]] = []

    for ev in evs:
        seq = int(ev.get("seq") or 0)
        if seq > max_seq:
            max_seq = seq
        if seq <= after_seq:
            continue

        ename = ev.get("event_name", "")
        if ename == "message.assistant" and not is_commentary(ev):
            c = _extract_choices(ev)
            if c:
                latest_choices = c
            if _has_secure_input(ev):
                has_secure_input = True

        resources.extend(event_resources(ev))
        if ename == "message.assistant":
            txt = _clean_text(fmt_event(ev).get("text"))
            if is_commentary(ev):
                if txt:
                    commentary.append(txt)
            elif txt or _extract_choices(ev):
                new_messages.append({
                    "seq": seq,
                    "role": "assistant",
                    "text": txt,
                    "choices": _extract_choices(ev),
                    "has_secure_input": _has_secure_input(ev),
                })

    downloaded_media: list[dict[str, Any]] = []
    if download_media and media_dir and resources:
        with contextlib.suppress(Exception):
            downloaded_media = _download_resources(gw, resources, media_dir)

    return {
        "vm_sleeping": False,
        "vm_id": gw.vm_id,
        "max_seq": max_seq,
        "new_messages": new_messages,
        "commentary": commentary,
        "choices": latest_choices,
        "has_secure_input": has_secure_input,
        "pending_inputs": pending_inputs,
        "browser_state": browser_state,
        "media": downloaded_media,
    }


def _handle_credentials_capture(params: dict[str, Any]) -> dict[str, Any]:
    """Submit user-entered credentials or OTP directly to Meta Muse's official authd via Noise.
    Values are never logged or persisted locally by MuseHub."""
    page_url = str(params.get("page_url") or "").strip()
    if not page_url:
        raise ValueError("缺少目标网页地址 page_url")
    capture_auth = str(params.get("capture_authorization") or "").strip()
    session_id = str(params.get("session_id") or "").strip()
    verification_code = str(params.get("verification_code") or "").strip()
    username = str(params.get("username") or "").strip()
    password = str(params.get("password") or "")
    persist = bool(params.get("persist", True))

    uuid_re = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)

    if verification_code:
        body: dict[str, Any] = {
            "page_url": page_url,
            "idempotency_key": str(uuid.uuid4()),
            "label": None,
            "fields": [{"name": "verification_code", "value": verification_code, "protected": True}],
            "lifetime": "on_read",
        }
    else:
        if not username and not password:
            raise ValueError("请填写账号/邮箱或密码")
        fields: list[dict[str, Any]] = []
        if username:
            fields.append({"name": "username", "value": username, "protected": True})
        if password:
            fields.append({"name": "password", "value": password, "protected": True})
        body = {
            "page_url": page_url,
            "idempotency_key": str(uuid.uuid4()),
            "label": None,
            "fields": fields,
            "lifetime": "persist" if persist else "on_read",
        }

    if session_id and uuid_re.match(session_id):
        body["session_id"] = session_id
    if capture_auth:
        body["capture_authorization"] = capture_auth

    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"), wake=True)
    res = gw.call_json("credentials.capture", body=body, timeout=25)
    _touch_cached_gw()
    cred_id = res.get("credential_id") if isinstance(res, dict) else None
    return {"captured": True, "credential_id": cred_id, "lifetime": body["lifetime"]}


def _handle_browser_snapshot(params: dict[str, Any]) -> dict[str, Any]:
    action_id = str(params.get("action_id") or "").strip()
    if not action_id or any(ch in action_id for ch in ("/", "\\", "..", "?", "#")):
        raise ValueError("无效的 browser action_id")
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"), wake=False)
    raw = gw.request("browser_activity.snapshot", path_params={"action_id": action_id}, timeout=20)
    mime = "image/jpeg"
    if raw.startswith(b"\x89PNG"):
        mime = "image/png"
    elif raw.startswith(b"RIFF") and b"WEBP" in raw[:16]:
        mime = "image/webp"
    return {"mime": mime, "data_base64": base64.b64encode(raw).decode("ascii"), "bytes": len(raw)}


def _handle_chat_cancel(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    body = {"session_id": params["session_id"]} if params.get("session_id") else {}
    raw = gw.call_json("chat.cancel", body=body, timeout=15)
    return {"cancelled": True, "raw": raw}


def _handle_approvals_list(params: dict[str, Any]) -> dict[str, Any]:
    wake = bool(params.get("wake", False))
    for attempt in range(2):
        try:
            gw = _get_gateway(
                params["cookies"],
                vm_id=params.get("vm_id"),
                force_fresh=attempt > 0,
                wake=wake,
                max_idle_sec=240.0,
            )
            raw = gw.call_json("egress.approvals", body={}, timeout=6)
            _touch_cached_gw()
            return {"approvals": _normalize_approvals(raw), "vm_sleeping": False}
        except Exception as exc:
            if attempt == 0 and _is_stale_socket_err(exc):
                _close_cached_gw()
                continue
            if not wake and (_is_vm_sleeping_err(exc) or isinstance(exc, TimeoutError) or "timed out" in str(exc).lower()):
                return {"approvals": [], "vm_sleeping": True}
            raise
    return {"approvals": [], "vm_sleeping": True}


def _handle_approvals_decide(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    aid = str(params.get("approval_id") or "").strip()
    if not aid or any(ch in aid for ch in ("/", "?", "#", "\\", "..")):
        raise ValueError("无效的审批 ID")
    raw_dec = str(params.get("decision") or "allow_once").strip().lower()
    decision_map = {
        "allow": "allow_once",
        "approve": "allow_once",
        "allow_once": "allow_once",
        "allow_always": "allow_always",
        "deny": "deny",
        "reject": "deny",
    }
    decision = decision_map.get(raw_dec)
    if not decision:
        raise ValueError(f"不支持的审批动作: {raw_dec}")

    body: dict[str, Any] = {
        "approval_id": aid,
        "decision": decision,
        "notification_channel": "ui",
    }
    if decision == "allow_always":
        scope = str(params.get("allow_always_scope") or "destination_domain").strip() or "destination_domain"
        body["always_scope"] = scope
        body["allow_always_scope"] = scope
    if params.get("message_revision") is not None:
        body["expected_message_revision"] = params["message_revision"]

    res = gw.call_json("egress.approval.decide", path_params={"approval_id": aid}, body=body, timeout=20)
    return {"decided": True, "approval_id": aid, "decision": decision, "raw": res}


def _handle_computer_context(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    ctx = gw.call_json("computer.context", body={}, timeout=15)
    return {"context": ctx}


def _handle_file_download(params: dict[str, Any]) -> dict[str, Any]:
    gw = _get_gateway(params["cookies"], vm_id=params.get("vm_id"))
    saved = _download_resources(gw, [{"path": params["ref"]}], params["media_dir"])
    return {"downloads": saved}


def _dispatch(req: dict[str, Any]) -> None:
    req_id = str(req.get("id") or "")
    method = str(req.get("method") or "")
    params = req.get("params") or {}

    try:
        if method == "ping":
            mode, _ = _proxy_config()
            result: dict[str, Any] = {"pong": True, "pid": os.getpid(), "proxy_mode": mode}
        elif method == "proxy.check":
            result = _handle_proxy_check(params)
        elif method == "quota.check":
            result = _handle_quota_check(params)
        elif method == "auth.check":
            result = _handle_auth_check(params)
        elif method == "sessions.list":
            result = _handle_sessions_list(params)
        elif method == "session.start":
            result = _handle_session_start(params)
        elif method == "chat.history":
            result = _handle_chat_history(params)
        elif method == "chat.send":
            result = _handle_chat_send(req_id, params)
        elif method == "chat.sync_latest":
            result = _handle_chat_sync_latest(params)
        elif method == "chat.cancel":
            result = _handle_chat_cancel(params)
        elif method == "approvals.list":
            result = _handle_approvals_list(params)
        elif method == "approvals.decide":
            result = _handle_approvals_decide(params)
        elif method == "computer.context":
            result = _handle_computer_context(params)
        elif method == "browser.snapshot":
            result = _handle_browser_snapshot(params)
        elif method == "credentials.capture":
            result = _handle_credentials_capture(params)
        elif method == "file.download":
            result = _handle_file_download(params)
        elif method == "close":
            _close_cached_gw()
            result = {"closed": True}
        else:
            raise ValueError(f"Unknown worker method: {method}")
        _emit({"type": "response", "id": req_id, "ok": True, "result": result})
    except Exception as exc:
        code, message = _classify_error(exc)
        if code in ("AUTH_EXPIRED", "PROXY_ERROR", "TIMEOUT", "VM_UNAVAILABLE", "GATEWAY_ERROR") or _is_stale_socket_err(exc):
            _close_cached_gw()
        _emit({"type": "response", "id": req_id, "ok": False, "error": {"code": code, "message": message}})


def main() -> int:
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except json.JSONDecodeError:
                continue
            _dispatch(req)
    finally:
        _close_cached_gw()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
