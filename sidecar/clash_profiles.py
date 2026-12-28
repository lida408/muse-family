#!/usr/bin/env python3
"""Safe Clash Verge profile reader & isolated multi-port Mihomo config generator.

Security invariants:
- NEVER outputs proxy server hostnames, passwords, UUIDs, private keys, or subscription URLs.
- Only returns sanitized node display names, protocol types, and local 127.0.0.1 port mappings.
- Generated Mihomo runtime config is written chmod 0600, binds strictly to 127.0.0.1,
  disables LAN sharing, disables TUN, and disables external controller.
"""

from __future__ import annotations

import json
import os
import re
import sys
from typing import Any

import yaml

INFO_NODE_RE = re.compile(
    r"(剩余流量|套餐到期|到期时间|距离下次重置|官网|最新地址|订阅|余额|过期|维护|公告|故障|测试|traffic|expire|reset|website|notice)",
    re.IGNORECASE,
)

SKIP_TYPES = {"direct", "reject", "reject-drop", "pass", "compatible"}


def _clash_verge_dirs() -> list[str]:
    home = os.path.expanduser("~")
    appdata = os.environ.get("APPDATA") or ""
    local_appdata = os.environ.get("LOCALAPPDATA") or ""
    xdg_data = os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share")
    xdg_config = os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config")
    candidates = [
        os.path.join(home, "Library", "Application Support", "io.github.clash-verge-rev.clash-verge-rev"),
        os.path.join(xdg_data, "io.github.clash-verge-rev.clash-verge-rev"),
        os.path.join(xdg_config, "io.github.clash-verge-rev.clash-verge-rev"),
        os.path.join(xdg_config, "clash-verge"),
        os.path.join(xdg_config, "mihomo"),
        os.path.join(home, ".config", "clash-verge"),
        os.path.join(home, ".config", "mihomo"),
    ]
    if appdata:
        candidates.extend([
            os.path.join(appdata, "io.github.clash-verge-rev.clash-verge-rev"),
            os.path.join(appdata, "clash-verge"),
        ])
    if local_appdata:
        candidates.append(os.path.join(local_appdata, "io.github.clash-verge-rev.clash-verge-rev"))
    seen: set[str] = set()
    out: list[str] = []
    for d in candidates:
        real = os.path.realpath(d)
        if real not in seen and os.path.isdir(d):
            seen.add(real)
            out.append(d)
    return out


def _is_usable_proxy(p: Any) -> bool:
    if not isinstance(p, dict):
        return False
    name = str(p.get("name") or "").strip()
    ptype = str(p.get("type") or "").strip().lower()
    if not name or not ptype or ptype in SKIP_TYPES:
        return False
    if INFO_NODE_RE.search(name):
        return False
    return True


def _load_yaml(path: str) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8", errors="ignore") as fh:
        data = yaml.safe_load(fh)
    return data if isinstance(data, dict) else {}


def _discover_profile_files() -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    seen_paths: set[str] = set()

    for base in _clash_verge_dirs():
        pfile = os.path.join(base, "profiles.yaml")
        profiles_dir = os.path.join(base, "profiles")
        if os.path.isfile(pfile):
            try:
                meta = _load_yaml(pfile)
                current_uid = meta.get("current")
                for item in meta.get("items") or []:
                    if not isinstance(item, dict):
                        continue
                    if item.get("type") not in ("remote", "local"):
                        continue
                    fname = item.get("file")
                    if not fname:
                        continue
                    fpath = os.path.join(profiles_dir, fname)
                    if not os.path.isfile(fpath):
                        continue
                    real = os.path.realpath(fpath)
                    if real in seen_paths:
                        continue
                    seen_paths.add(real)
                    found.append({
                        "uid": str(item.get("uid") or fname),
                        "name": str(item.get("name") or fname),
                        "active": bool(current_uid and item.get("uid") == current_uid),
                        "file": fname,
                        "path": real,
                    })
            except Exception:
                pass

        # Also check any standalone profile YAML files with proxies not indexed in profiles.yaml
        if os.path.isdir(profiles_dir):
            for fname in sorted(os.listdir(profiles_dir)):
                if not fname.endswith((".yaml", ".yml")):
                    continue
                if fname.lower() in ("merge.yaml", "script.yaml") or ".bak" in fname.lower():
                    continue
                fpath = os.path.realpath(os.path.join(profiles_dir, fname))
                if fpath in seen_paths or not os.path.isfile(fpath):
                    continue
                seen_paths.add(fpath)
                found.append({
                    "uid": f"file:{fname}",
                    "name": fname,
                    "active": False,
                    "file": fname,
                    "path": fpath,
                })

    return found


def cmd_list_profiles() -> dict[str, Any]:
    profiles_out = []
    for entry in _discover_profile_files():
        try:
            doc = _load_yaml(entry["path"])
            raw_proxies = doc.get("proxies") or []
            usable = [p for p in raw_proxies if _is_usable_proxy(p)]
            if not usable:
                continue
            profiles_out.append({
                "uid": entry["uid"],
                "name": entry["name"],
                "active": entry["active"],
                "total_proxies": len(raw_proxies),
                "usable_count": len(usable),
                "nodes": [
                    {
                        "name": str(p.get("name")).strip(),
                        "type": str(p.get("type")).strip().lower(),
                    }
                    for p in usable
                ],
            })
        except Exception:
            continue

    # Sort profiles with more usable nodes first so multi-node subscriptions appear at top
    profiles_out.sort(key=lambda x: (-x["usable_count"], not x["active"], x["name"]))
    return {"profiles": profiles_out}


def cmd_build_config(payload: dict[str, Any]) -> dict[str, Any]:
    profile_uids = [str(u) for u in (payload.get("profile_uids") or []) if u]
    requested_nodes = [str(n) for n in (payload.get("node_names") or []) if n]
    raw_max = int(payload.get("max_nodes") or 0)
    max_nodes = 500 if raw_max <= 0 else max(1, min(500, raw_max))
    base_port = max(1024, min(60000, int(payload.get("base_port") or 17901)))
    out_path = str(payload["out_path"])

    all_entries = {e["uid"]: e for e in _discover_profile_files()}
    chosen_entries = [all_entries[u] for u in profile_uids if u in all_entries]
    if not chosen_entries:
        raise ValueError("未找到选中的 Clash 配置文件")

    # Collect usable proxies across chosen profiles (deduplicate by name cleanly)
    selected_proxies: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    req_set = set(requested_nodes)

    for entry in chosen_entries:
        doc = _load_yaml(entry["path"])
        for p in doc.get("proxies") or []:
            if not _is_usable_proxy(p):
                continue
            orig_name = str(p.get("name")).strip()
            if req_set and orig_name not in req_set:
                continue
            name = orig_name
            suffix = 2
            while name in seen_names:
                name = f"{orig_name} #{suffix}"
                suffix += 1
            seen_names.add(name)
            clone = dict(p)
            clone["name"] = name
            # Explicitly strip any interface-name so secondary Mihomo obeys host PF & utun routing
            clone.pop("interface-name", None)
            selected_proxies.append(clone)
            if not req_set and len(selected_proxies) >= max_nodes:
                break
        if not req_set and len(selected_proxies) >= max_nodes:
            break

    if not selected_proxies:
        raise ValueError("所选配置中没有可用的代理节点")

    listeners = []
    mappings = []
    for idx, proxy in enumerate(selected_proxies):
        port = base_port + idx
        listeners.append({
            "name": f"muse-port-{port}",
            "type": "mixed",
            "port": port,
            "listen": "127.0.0.1",
            "proxy": proxy["name"],
        })
        mappings.append({
            "port": port,
            "node_name": proxy["name"],
            "type": str(proxy.get("type", "")).lower(),
            "url": f"http://127.0.0.1:{port}",
            "socks_url": f"socks5h://127.0.0.1:{port}",
        })

    cfg: dict[str, Any] = {
        "mixed-port": 0,
        "allow-lan": False,
        "bind-address": "127.0.0.1",
        "mode": "direct",
        "log-level": "warning",
        "ipv6": False,
        "external-controller": "",
        "tun": {"enable": False},
        "dns": {
            "enable": True,
            "listen": "127.0.0.1:0",
            "ipv6": False,
            "enhanced-mode": "fake-ip",
            # Target domains are forwarded remotely via socks5h:// (never resolved locally).
            # Pure encrypted DoH only — zero domestic or plaintext ISP DNS.
            "default-nameserver": ["1.1.1.1", "8.8.8.8"],
            "proxy-server-nameserver": ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"],
            "nameserver": ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"],
        },
        "proxies": selected_proxies,
        "listeners": listeners,
    }

    out_dir = os.path.dirname(out_path)
    os.makedirs(out_dir, mode=0o700, exist_ok=True)
    try:
        os.chmod(out_dir, 0o700)
    except OSError:
        pass
    tmp_path = out_path + ".tmp"
    fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        try:
            os.fchmod(fd, 0o600)
        except OSError:
            pass
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            yaml.safe_dump(cfg, fh, allow_unicode=True, sort_keys=False)
    except Exception:
        raise
    os.replace(tmp_path, out_path)

    return {
        "count": len(mappings),
        "base_port": base_port,
        "mappings": mappings,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing command"}))
        return 1
    cmd = sys.argv[1]
    try:
        if cmd == "list-profiles":
            res = cmd_list_profiles()
        elif cmd == "build-config":
            payload = json.loads(sys.stdin.read() or "{}")
            res = cmd_build_config(payload)
        else:
            raise ValueError(f"unknown command: {cmd}")
        print(json.dumps({"ok": True, "result": res}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
