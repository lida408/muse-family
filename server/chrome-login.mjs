/**
 * Per-account isolated Chrome launcher + optional automatic `hatch_sess` capture over local CDP.
 *
 * Isolation guarantee:
 * - Each account has its own `--user-data-dir=<dataDir>/chrome-profiles/<account_id>`.
 * - Launches with account's own `--proxy-server` + WebRTC non-proxied UDP leak protection.
 * - Multiple accounts (10-20+) can open independent Chrome windows simultaneously without
 *   ever sharing cookies, LocalStorage, IndexedDB, or browser fingerprint profile state.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { toChromeProxyArg, inferLocaleForAccount } from './proxy.mjs';
import { normalizeMuseCookies } from './cookies.mjs';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function findChromeBinary() {
  const candidates = [
    process.env.MUSEHUB_CHROME_PATH,
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    // Windows
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/brave-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function fetchCdpWsUrl(port) {
  const resp = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
  if (!resp.ok) return null;
  const d = await resp.json();
  return d.webSocketDebuggerUrl || null;
}

async function cdpSend(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error(`CDP timeout: ${method}`));
    }, 5000);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          ws.close();
          if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
          else resolve(msg.result || {});
        }
      } catch {
        // ignore
      }
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function cdpGetAllCookies(wsUrl) {
  const r = await cdpSend(wsUrl, 'Storage.getCookies');
  return r.cookies || [];
}

function sanitizeMuseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return 'https://muse.ai/';
  try {
    const u = new URL(rawUrl.trim());
    if (
      u.protocol === 'https:' &&
      (u.hostname === 'muse.ai' ||
        u.hostname.endsWith('.muse.ai') ||
        u.hostname === 'agent.meta.ai' ||
        u.hostname.endsWith('.meta.ai'))
    ) {
      return u.toString();
    }
  } catch {
    // ignore
  }
  return 'https://muse.ai/';
}

function parseCookieHeaderToCdp(cookieHeader) {
  const cookies = [];
  for (const part of String(cookieHeader || '').split(';')) {
    const seg = part.trim();
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    const name = seg.slice(0, eq).trim();
    const value = seg.slice(eq + 1).trim();
    if (!name || !value) continue;
    cookies.push({
      name,
      value,
      domain: '.muse.ai',
      path: '/',
      secure: true,
      httpOnly: name === 'hatch_sess',
      sameSite: 'Lax',
      url: 'https://muse.ai/',
    });
  }
  return cookies;
}

async function waitForCdp(port, maxMs = 8000) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    try {
      const ws = await fetchCdpWsUrl(port);
      if (ws) return ws;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

async function navigateFirstPageOrNewTab(port, url, { newTab = false, timezone = '' } = {}) {
  try {
    const listResp = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    if (listResp.ok) {
      const pages = await listResp.json();
      const firstPage = (pages || []).find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
      if (firstPage && !newTab) {
        if (timezone) {
          await cdpSend(firstPage.webSocketDebuggerUrl, 'Emulation.setTimezoneOverride', { timezoneId: timezone }).catch(() => {});
        }
        await cdpSend(firstPage.webSocketDebuggerUrl, 'Page.navigate', { url });
        return true;
      }
    }
    const wsUrl = await fetchCdpWsUrl(port);
    if (wsUrl) {
      await cdpSend(wsUrl, 'Target.createTarget', { url });
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function tryPrefillEmailInput(port, email) {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@')) return false;
  // Wait briefly for redirect/render of checkpoint/login page, then gently populate an empty email input
  // without ever clicking submit or bypassing verification.
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const listResp = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
      if (!listResp.ok) continue;
      const pages = await listResp.json();
      const page = (pages || []).find((p) => p.type === 'page' && p.webSocketDebuggerUrl && /muse\.ai|meta\.com|meta\.ai/i.test(p.url || ''));
      if (!page) continue;
      const expr = `(() => {
        const el = document.querySelector('input[type="email"], input[name*="email" i], input[autocomplete="email"], input[autocomplete="username"], input[placeholder*="email" i]');
        if (!el || el.value) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(el, ${JSON.stringify(clean)});
        else el.value = ${JSON.stringify(clean)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.focus();
        return true;
      })()`;
      const res = await cdpSend(page.webSocketDebuggerUrl, 'Runtime.evaluate', { expression: expr, returnByValue: true });
      if (res?.result?.value === true) return true;
    } catch {
      // page still navigating
    }
  }
  return false;
}

export class ChromeManager {
  constructor(dataDir, events) {
    this.profilesRoot = path.join(dataDir, 'chrome-profiles');
    fs.mkdirSync(this.profilesRoot, { recursive: true, mode: 0o700 });
    this.events = events;
    this.sessions = new Map(); // accountId -> { proc, port, capturing, startedAt }
  }

  profileDir(accountId) {
    if (!SAFE_ID_RE.test(accountId)) throw new Error('Invalid account ID');
    const dir = path.join(this.profilesRoot, accountId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  status(accountId) {
    const s = this.sessions.get(accountId);
    if (!s || s.proc.exitCode !== null) {
      this.sessions.delete(accountId);
      return { open: false, capturing: false };
    }
    return { open: true, capturing: s.capturing, port: s.port, startedAt: s.startedAt };
  }

  listOpen() {
    const out = [];
    for (const [id, s] of this.sessions.entries()) {
      if (s.proc.exitCode !== null) {
        this.sessions.delete(id);
        continue;
      }
      out.push({ account_id: id, capturing: s.capturing, started_at: s.startedAt });
    }
    return out;
  }

  /**
   * Launch an isolated Chrome window for `accountRuntime`.
   * When `captureCookies` is true, watches local CDP until `hatch_sess` is present on muse.ai,
   * invokes `onCaptured(normalizedCookies)`, and optionally closes or keeps the window open.
   */
  async launch(
    accountRuntime,
    {
      captureCookies = false,
      injectExistingCookies = null,
      skipInitialHash = null,
      closeAfterCapture = false,
      onCaptured = null,
      onReviveProbe = null,
      prefillEmail = '',
      targetUrl = '',
    } = {}
  ) {
    const chromeBin = findChromeBinary();
    if (!chromeBin) {
      throw new Error('未在本机找到 Google Chrome / Chromium / Brave / Edge，请安装 Chrome 或使用 Cookie 导入');
    }

    const safeUrl = sanitizeMuseUrl(targetUrl);
    const hasSavedCookie = Boolean(
      accountRuntime.cookie && (injectExistingCookies === null ? !captureCookies : injectExistingCookies)
    );

    const proxyFp = accountRuntime.proxy_url
      ? crypto.createHash('sha256').update(accountRuntime.proxy_url).digest('hex').slice(0, 16)
      : 'direct';

    const existing = this.sessions.get(accountRuntime.id);
    if (existing && existing.proc.exitCode === null) {
      if (existing.proxyFp !== proxyFp) {
        // Proxy changed while Chrome was open: close the old process so --proxy-server takes effect
        await this.closeAndWait(accountRuntime.id);
      } else {
        if (captureCookies && !existing.capturing) {
          this._watchCookies(accountRuntime, existing, { closeAfterCapture, onCaptured, skipInitialHash, onReviveProbe });
        }
        if (targetUrl) {
          await navigateFirstPageOrNewTab(existing.port, safeUrl, { newTab: true });
        }
        return { alreadyOpen: true, port: existing.port, navigated: Boolean(targetUrl), autoLoggedIn: hasSavedCookie };
      }
    }

    const userDataDir = this.profileDir(accountRuntime.id);
    const port = await getFreePort();
    const locale = inferLocaleForAccount(accountRuntime);
    const args = [
      `--user-data-dir=${userDataDir}`,
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--enforce-webrtc-ip-permission-check',
      '--disable-blink-features=AutomationControlled',
      `--lang=${locale.lang}`,
    ];

    let proxyNote = null;
    if (accountRuntime.proxy_url) {
      const chromeProxy = toChromeProxyArg(accountRuntime.proxy_url);
      if (chromeProxy) {
        args.push(`--proxy-server=${chromeProxy.flag}`);
        // Prevent local DNS leaks: force Chromium to send hostnames through the proxy instead of local DNS
        args.push('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
        args.push('--disable-features=AsyncDns');
        if (chromeProxy.hasAuth) {
          proxyNote = '该代理带有账号密码，Chrome 弹窗时输入一次即可保存（或直接用协议后台模式自动带鉴权）。';
        }
      }
    }

    // If we have saved Muse cookies (e.g. .txt imported account), open about:blank first,
    // inject this account's own .muse.ai cookies into its isolated profile via local CDP, then navigate straight to safeUrl!
    args.push(hasSavedCookie ? 'about:blank' : safeUrl);

    const childEnv = { ...process.env, TZ: locale.timezone };
    for (const k of Object.keys(childEnv)) {
      if (k.startsWith('MUSEHUB_') || k.startsWith('MUSE_HUB_')) delete childEnv[k];
    }
    const proc = spawn(chromeBin, args, {
      env: childEnv,
      stdio: 'ignore',
      detached: false,
    });

    const sess = { proc, port, proxyFp, capturing: false, startedAt: new Date().toISOString() };
    this.sessions.set(accountRuntime.id, sess);

    proc.on('exit', () => {
      if (this.sessions.get(accountRuntime.id) === sess) {
        this.sessions.delete(accountRuntime.id);
      }
      this.events?.emit('chrome.closed', { account_id: accountRuntime.id });
    });

    this.events?.emit('chrome.opened', { account_id: accountRuntime.id, capturing: captureCookies, timezone: locale.timezone, lang: locale.lang });

    if (hasSavedCookie) {
      (async () => {
        const wsUrl = await waitForCdp(port, 8000);
        if (wsUrl) {
          const cdpCookies = parseCookieHeaderToCdp(accountRuntime.cookie);
          if (cdpCookies.length > 0) {
            try {
              await cdpSend(wsUrl, 'Storage.setCookies', { cookies: cdpCookies });
            } catch {
              // ignore
            }
          }
          await navigateFirstPageOrNewTab(port, safeUrl, { newTab: false, timezone: locale.timezone });
          if (prefillEmail) {
            tryPrefillEmailInput(port, prefillEmail).catch(() => {});
          }
        }
      })().catch(() => {});
    } else if (prefillEmail) {
      (async () => {
        const wsUrl = await waitForCdp(port, 8000);
        if (wsUrl) await tryPrefillEmailInput(port, prefillEmail);
      })().catch(() => {});
    }

    if (captureCookies) {
      this._watchCookies(accountRuntime, sess, { closeAfterCapture, onCaptured, skipInitialHash, onReviveProbe });
    }

    return {
      launched: true,
      port,
      userDataDir,
      proxyNote,
      autoLoggedIn: hasSavedCookie,
      targetUrl: safeUrl,
      timezone: locale.timezone,
      lang: locale.lang,
    };
  }

  _watchCookies(accountRuntime, sess, { closeAfterCapture, onCaptured, skipInitialHash = null, onReviveProbe = null }) {
    sess.capturing = true;
    const deadline = Date.now() + 10 * 60_000;
    const accountId = accountRuntime.id;
    let lastProbeAt = Date.now();

    const poll = async () => {
      while (Date.now() < deadline && sess.proc.exitCode === null && sess.capturing) {
        await new Promise((r) => setTimeout(r, 2000));
        if (sess.proc.exitCode !== null || !sess.capturing) break;
        try {
          const wsUrl = await fetchCdpWsUrl(sess.port);
          if (!wsUrl) continue;
          const allCookies = await cdpGetAllCookies(wsUrl);
          const museCookies = allCookies.filter((c) => {
            const d = String(c.domain || '').toLowerCase().replace(/^\./, '');
            return d === 'muse.ai' || d.endsWith('.muse.ai');
          });
          if (!museCookies.some((c) => c.name === 'hatch_sess' && c.value)) {
            continue;
          }
          const normalized = normalizeMuseCookies(JSON.stringify(museCookies));
          // In revival mode, ignore the pre-injected initial cookie hash until either it rotates
          // OR an onReviveProbe confirms Meta cleared the checkpoint on the existing session!
          if (skipInitialHash && normalized.hash === skipInitialHash) {
            if (onReviveProbe && Date.now() - lastProbeAt >= 8000) {
              lastProbeAt = Date.now();
              const ok = await onReviveProbe(normalized).catch(() => false);
              if (ok) {
                sess.capturing = false;
                this.events?.emit('account.revived', { account_id: accountId, account_name: accountRuntime.name });
                if (closeAfterCapture) this.close(accountId);
                return;
              }
            }
            continue;
          }
          sess.capturing = false;
          if (onCaptured) {
            await onCaptured(normalized);
          }
          this.events?.emit('chrome.captured', {
            account_id: accountId,
            cookie_names: normalized.cookieNames,
          });
          if (closeAfterCapture) {
            this.close(accountId);
          }
          return;
        } catch {
          // Browser still starting or user still signing in
        }
      }
      sess.capturing = false;
    };

    poll().catch(() => {
      sess.capturing = false;
    });
  }

  close(accountId) {
    const s = this.sessions.get(accountId);
    if (!s) return false;
    s.capturing = false;
    try {
      s.proc.kill('SIGTERM');
    } catch {}
    this.sessions.delete(accountId);
    return true;
  }

  async closeAndWait(accountId, timeoutMs = 3500) {
    const s = this.sessions.get(accountId);
    if (!s) return false;
    const proc = s.proc;
    this.close(accountId);
    if (proc.exitCode !== null) return true;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {}
        finish();
      }, timeoutMs);
      proc.once('exit', finish);
    });
    return true;
  }

  removeProfileData(accountId) {
    this.close(accountId);
    if (!SAFE_ID_RE.test(accountId)) return;
    const dir = path.join(this.profilesRoot, accountId);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  shutdown() {
    for (const id of [...this.sessions.keys()]) {
      this.close(id);
    }
  }
}
