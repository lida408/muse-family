#!/usr/bin/env node
/**
 * MuseHub Local Server (127.0.0.1 only, zero npm dependencies).
 * Provides:
 *   - Offline Web Control Console (`web/`)
 *   - Authenticated REST API for account management, proxy pool, isolated Chrome login,
 *     single chat, and multi-account batch task dispatch
 *   - Real-time SSE updates (`/api/events`)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Vault, safeEqual } from './vault.mjs';
import { Store, nowIso } from './db.mjs';
import { normalizeMuseCookies, parseBatchAccounts } from './cookies.mjs';
import { normalizeProxyUrl, detectIpConflicts, interleaveProxiesByRegion, inferLocaleForAccount, PROXY_PRESETS } from './proxy.mjs';
import { EventHub } from './sse.mjs';
import { WorkerPool, resolvePythonBinary } from './worker-pool.mjs';
import { ChromeManager, findChromeBinary } from './chrome-login.mjs';
import { Dispatcher } from './dispatcher.mjs';
import { ClashRouter } from './clash-router.mjs';
import { startSandboxDemo } from './demo-runner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(PROJECT_ROOT, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const SAFE_INLINE_MEDIA_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.mp4', '.webm', '.mp3', '.wav',
  '.pdf', '.txt', '.md',
]);

function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader) return true;
  const h = String(hostHeader).trim().toLowerCase();
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h);
}

function isLoopbackOrigin(origin) {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]' || u.hostname === '::1');
  } catch {
    return false;
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('请求体超出大小限制');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('请求体不是有效的 JSON');
    err.status = 400;
    throw err;
  }
}

function safePathInside(baseDir, ...segments) {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return target;
}

const DETECT_LOCAL_PY_SNIPPET = `
import json, sys
try:
    import muse_cli.browsers as b
except Exception as e:
    print(json.dumps({"ok": False, "reason": str(e)}))
    sys.exit(0)

found = []
seen = set()
if b.supported():
    for bname in ("chrome", "arc", "brave", "edge", "chromium"):
        try:
            jar, src = b.read_cookies(bname)
            sess = next((c["value"] for c in jar if c.get("name") == "hatch_sess" and c.get("value")), None)
            if sess and sess not in seen:
                seen.add(sess)
                found.append({"source": src, "browser": bname, "cookies": jar})
        except Exception:
            pass
try:
    jar, src = b.read_firefox_cookies()
    sess = next((c["value"] for c in jar if c.get("name") == "hatch_sess" and c.get("value")), None)
    if sess and sess not in seen:
        seen.add(sess)
        found.append({"source": src, "browser": "firefox", "cookies": jar})
except Exception:
    pass

print(json.dumps({"ok": True, "sessions": found}))
`.trim();

export function detectLocalBrowserSessions({
  projectRoot = PROJECT_ROOT,
  env = process.env,
  timeoutMs = 15_000,
} = {}) {
  const pythonBin = resolvePythonBinary(projectRoot, { env });
  return new Promise((resolve) => {
    execFile(
      pythonBin,
      ['-c', DETECT_LOCAL_PY_SNIPPET],
      {
        cwd: projectRoot,
        env: { ...process.env, ...env, PYTHONIOENCODING: 'utf-8' },
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ ok: false, sessions: [] });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim());
          resolve({
            ok: Boolean(parsed.ok),
            sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          });
        } catch {
          resolve({ ok: false, sessions: [] });
        }
      }
    );
  });
}

export function createMuseHubApp({
  projectRoot = PROJECT_ROOT,
  dataDir = path.join(PROJECT_ROOT, 'data'),
  port = Number(process.env.MUSEHUB_PORT || 4321),
  useKeychain = process.platform === 'darwin',
  detectLocalEnv = null,
} = {}) {
  const vault = new Vault(dataDir, { useKeychain }).init();
  const store = new Store(dataDir, vault);
  const events = new EventHub();
  const pool = new WorkerPool(projectRoot, {
    maxWorkers: Number(store.getSetting('max_active_workers') || 25),
    idleTtlMs: Number(store.getSetting('worker_idle_ttl_sec') || 900) * 1000,
  });
  const chrome = new ChromeManager(dataDir, events);
  const dispatcher = new Dispatcher({ store, pool, events, dataDir });
  const clash = new ClashRouter({ projectRoot, dataDir, events });

  // Fast in-memory cache for Sentinel approvals (avoids 20s+ re-scans on every tab switch!)
  const APPROVALS_CACHE_TTL_MS = 60_000;
  const approvalsCache = {
    byAccount: new Map(), // accountId -> Array<approval>
    lastScannedAt: 0,
    lastDurationMs: 0,
    scanning: false,
    scanPromise: null,
  };

  function getCachedApprovals() {
    const out = [];
    for (const list of approvalsCache.byAccount.values()) {
      for (const ap of list) out.push(ap);
    }
    return out;
  }

  function upsertCachedApproval(accountId, approval) {
    if (!accountId || !approval?.approval_id) return;
    const acc = store.getAccountPublic(accountId);
    const enriched = {
      ...approval,
      account_id: accountId,
      account_name: acc?.name || approval.account_name || accountId,
      group_name: acc?.group_name || approval.group_name || '',
    };
    const prev = approvalsCache.byAccount.get(accountId) || [];
    const next = [...prev.filter((x) => x.approval_id !== enriched.approval_id), enriched];
    approvalsCache.byAccount.set(accountId, next);
  }

  function removeCachedApproval(accountId, approvalId) {
    if (!accountId || !approvalId) return;
    const prev = approvalsCache.byAccount.get(accountId);
    if (!prev) return;
    const next = prev.filter((x) => x.approval_id !== approvalId);
    if (next.length > 0) approvalsCache.byAccount.set(accountId, next);
    else approvalsCache.byAccount.delete(accountId);
  }

  // Automatically ingest live Sentinel approval pushes from running tasks into cache
  const origEmit = events.emit.bind(events);
  events.emit = (eventName, payload) => {
    if (eventName === 'approvals.changed' && payload?.account_id && payload?.approval) {
      upsertCachedApproval(payload.account_id, payload.approval);
    }
    return origEmit(eventName, payload);
  };

  async function scanAllApprovals({ force = false } = {}) {
    const now = Date.now();
    if (!force && approvalsCache.lastScannedAt > 0 && now - approvalsCache.lastScannedAt < APPROVALS_CACHE_TTL_MS) {
      return {
        approvals: getCachedApprovals(),
        pending_inputs: collectPendingInputs(),
        cached: true,
        scanned_at: approvalsCache.lastScannedAt,
        duration_ms: approvalsCache.lastDurationMs,
        checked_accounts: 0,
        skipped_busy: 0,
        errors: [],
      };
    }

    if (approvalsCache.scanPromise) {
      return approvalsCache.scanPromise;
    }

    approvalsCache.scanning = true;
    const startedMs = Date.now();
    const run = (async () => {
      const allActive = store
        .listAccounts()
        .filter(
          (a) =>
            a.enabled &&
            a.has_cookie &&
            a.status !== 'auth_expired' &&
            a.status !== 'checkpoint_required' &&
            a.status !== 'proxy_error'
        );
      const activeIdSet = new Set(allActive.map((a) => a.id));
      for (const cachedAccId of [...approvalsCache.byAccount.keys()]) {
        if (!activeIdSet.has(cachedAccId)) approvalsCache.byAccount.delete(cachedAccId);
      }

      // Skip accounts currently busy running a task: their chat.send worker already pushes
      // approval_needed in real time, and querying them would block behind chat.send!
      const toScan = [];
      let skippedBusy = 0;
      for (const acc of allActive) {
        if (pool.isAccountBusy(acc.id) || dispatcher.runningAccountIds.has(acc.id)) {
          skippedBusy += 1;
          continue;
        }
        toScan.push(acc);
      }

      const errors = [];
      // Single high-concurrency wave (up to 24 accounts in parallel) with tight 9s cap
      const concurrency = Math.min(24, Math.max(1, toScan.length));
      let cursor = 0;
      const workers = Array.from({ length: concurrency }, async () => {
        while (cursor < toScan.length) {
          const acc = toScan[cursor++];
          try {
            const runtime = store.getAccountRuntime(acc.id);
            const resAp = await pool.callAccount(
              runtime,
              'approvals.list',
              { cookies: runtime.cookie, vm_id: runtime.vm_id, wake: false },
              { timeoutMs: 9_000 }
            );
            const items = (resAp.approvals || []).map((ap) => ({
              ...ap,
              account_id: acc.id,
              account_name: acc.name,
              group_name: acc.group_name,
            }));
            if (items.length > 0) approvalsCache.byAccount.set(acc.id, items);
            else approvalsCache.byAccount.delete(acc.id);
          } catch (err) {
            if (err.code === 'CHECKPOINT_REQUIRED' || /checkpointrequired|checkpoint required/i.test(err.message || '')) {
              const flagged = store.updateAccount(acc.id, {
                status: 'checkpoint_required',
                status_detail: 'Meta 安全复核（已自动熔断保护）——点「一键复活」在独立 Chrome 验证',
                last_checked_at: nowIso(),
              });
              approvalsCache.byAccount.delete(acc.id);
              events.emit('account.updated', { account: flagged });
            }
            errors.push({ account_id: acc.id, account_name: acc.name, error: err.message });
          }
        }
      });
      await Promise.all(workers);

      approvalsCache.lastScannedAt = Date.now();
      approvalsCache.lastDurationMs = approvalsCache.lastScannedAt - startedMs;
      const approvals = getCachedApprovals();
      const pendingInputs = collectPendingInputs();
      events.emit('approvals.synced', {
        approvals,
        pending_inputs: pendingInputs,
        scanned_at: approvalsCache.lastScannedAt,
        duration_ms: approvalsCache.lastDurationMs,
      });
      return {
        approvals,
        pending_inputs: pendingInputs,
        cached: false,
        scanned_at: approvalsCache.lastScannedAt,
        duration_ms: approvalsCache.lastDurationMs,
        checked_accounts: toScan.length,
        skipped_busy: skippedBusy,
        errors,
      };
    })();

    approvalsCache.scanPromise = run;
    try {
      return await run;
    } finally {
      approvalsCache.scanning = false;
      approvalsCache.scanPromise = null;
    }
  }

  // Restart-stable UI CSRF token derived via HMAC from Keychain-protected apiToken
  // (protects against cross-site browser requests while preventing 401 on already-open tabs after server restarts)
  function getUiSessionToken() {
    const apiToken = store.getApiToken() || '';
    return 'ui_' + crypto.createHmac('sha256', apiToken).update('musehub-ui-session-v1').digest('hex').slice(0, 48);
  }

  function isAuthorized(req, urlObj) {
    const apiToken = store.getApiToken();
    const uiToken = getUiSessionToken();
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      const candidate = authHeader.slice(7).trim();
      if (safeEqual(candidate, apiToken) || safeEqual(candidate, uiToken)) return true;
    }
    const xToken = String(req.headers['x-musehub-token'] || '').trim();
    if (xToken && (safeEqual(xToken, uiToken) || safeEqual(xToken, apiToken))) return true;
    const qToken = urlObj.searchParams.get('token') || '';
    if (qToken && (safeEqual(qToken, uiToken) || safeEqual(qToken, apiToken))) return true;
    return false;
  }

  async function checkAccountHealth(accountId) {
    const runtime = store.getAccountRuntime(accountId);
    if (!runtime) throw Object.assign(new Error('账号不存在'), { status: 404 });

    let exitInfo = null;
    try {
      exitInfo = await pool.callAccount(runtime, 'proxy.check', {}, { timeoutMs: 25_000 });
      store.updateAccount(accountId, {
        exit_ip: exitInfo.exit_ip,
        exit_region: exitInfo.exit_region,
        exit_timezone: exitInfo.exit_timezone || null,
        ip_type: exitInfo.ip_type || null,
        isp_org: exitInfo.isp_org || null,
        proxy_latency_ms: exitInfo.latency_ms,
        proxy_checked_at: nowIso(),
      });
    } catch (err) {
      const updated = store.updateAccount(accountId, {
        status: 'proxy_error',
        status_detail: err.message,
        last_checked_at: nowIso(),
      });
      events.emit('account.updated', { account: updated });
      return { ok: false, account: updated, error: err.message, code: err.code || 'PROXY_ERROR' };
    }

    if (!runtime.cookie) {
      const updated = store.updateAccount(accountId, {
        status: 'needs_login',
        status_detail: `代理正常 (${exitInfo.exit_ip})，尚未导入或登录 Cookie`,
        last_checked_at: nowIso(),
      });
      events.emit('account.updated', { account: updated });
      return { ok: true, account: updated, exit: exitInfo };
    }

    try {
      const auth = await pool.callAccount(
        runtime,
        'auth.check',
        { cookies: runtime.cookie, vm_id: runtime.vm_id },
        { timeoutMs: 45_000 }
      );
      const updated = store.updateAccount(accountId, {
        status: auth.vm_healthy ? 'online' : 'idle',
        status_detail: auth.vm_healthy ? `在线 · ${auth.sessions_count || 0} 个会话` : '登录有效 · VM 休眠中（发任务时自动唤醒）',
        vm_id: auth.vm_id || runtime.vm_id,
        muse_email: auth.muse_email || runtime.muse_email,
        muse_name: auth.muse_name || runtime.muse_name,
        quota: auth.quota || runtime.quota,
        last_checked_at: nowIso(),
      });
      events.emit('account.updated', { account: updated });
      return { ok: true, account: updated, exit: exitInfo, auth };
    } catch (err) {
      const code = err.code || 'CHECK_ERROR';
      const status =
        code === 'CHECKPOINT_REQUIRED'
          ? 'checkpoint_required'
          : code === 'AUTH_EXPIRED'
            ? 'auth_expired'
            : code === 'VM_UNAVAILABLE'
              ? 'vm_unavailable'
              : code === 'PROXY_ERROR'
                ? 'proxy_error'
                : 'error';
      const updated = store.updateAccount(accountId, {
        status,
        status_detail: err.message,
        last_checked_at: nowIso(),
      });
      events.emit('account.updated', { account: updated });
      return { ok: false, account: updated, exit: exitInfo, error: err.message, code };
    }
  }

  function collectPendingInputs() {
    const pendingInputs = [];
    const seenCardKeys = new Set();
    for (const bMeta of store.listBatches(8)) {
      const fullB = store.getBatch(bMeta.id);
      for (const t of fullB?.tasks || []) {
        for (const card of t.pending_inputs || []) {
          const key = `${t.account_id}:${card.id || card.page_url}`;
          if (seenCardKeys.has(key)) continue;
          seenCardKeys.add(key);
          pendingInputs.push({
            ...card,
            account_id: t.account_id,
            account_name: t.account_name,
            batch_id: fullB.id,
            batch_title: fullB.title,
            task_id: t.id,
            session_id: t.session_id,
            browser_state: t.browser_state || null,
          });
        }
      }
    }
    return pendingInputs;
  }

  function buildOverview() {
    const accounts = store.listAccounts().map((acc) => ({
      ...acc,
      chrome: chrome.status(acc.id),
    }));
    const proxies = store.listProxies();
    const ipConflicts = detectIpConflicts(accounts);
    return {
      accounts,
      proxies,
      presets: PROXY_PRESETS,
      conflicts: ipConflicts,
      workers: pool.stats(),
      chrome_available: Boolean(findChromeBinary()),
      chrome_open: chrome.listOpen(),
      clash: clash.status(),
      vault_key_source: vault.keySource,
      batches: store.listBatches(30),
      approvals: getCachedApprovals(),
      approvals_scanned_at: approvalsCache.lastScannedAt,
      approvals_scanning: approvalsCache.scanning,
      pending_inputs: collectPendingInputs(),
      prefills: store.listPrefills(),
      prompt_presets: store.listPromptPresets(),
    };
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    // Strict DNS-Rebinding & cross-site protection: only accept loopback Host headers
    if (!isLoopbackHostHeader(req.headers.host)) {
      return sendJson(res, 403, { error: '禁止非本机 Host 访问（DNS Rebinding 防护）' });
    }

    // Handle Origin checks & CORS strictly scoped to the companion extension's import endpoint
    const origin = String(req.headers.origin || '');
    if (origin) {
      if (origin.startsWith('chrome-extension://')) {
        if (pathname === '/api/accounts/import-cookie-ext') {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-MuseHub-Token');
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
          if (method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
          }
        } else if (method === 'OPTIONS') {
          res.writeHead(403);
          res.end();
          return;
        }
      } else if (!isLoopbackOrigin(origin)) {
        return sendJson(res, 403, { error: '禁止跨站来源访问本机指挥台' });
      }
    }

    try {
      // ---- Public Health Check ----
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, name: 'MuseFamily', title_zh: '缪缪世家', version: '1.1.0' });
      }

      // ---- Serve Offline Web Console ----
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const filePath = safePathInside(WEB_DIR, rel);
        if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.html') {
          let html = fs.readFileSync(filePath, 'utf8');
          const ver = String(Date.now());
          html = html
            .replace('__MUSEHUB_UI_TOKEN__', getUiSessionToken())
            .replace('href="/style.css"', `href="/style.css?v=${ver}"`)
            .replace('src="/app.js"', `src="/app.js?v=${ver}"`);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(html);
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // ---- Authenticated API Gate ----
      if (!isAuthorized(req, urlObj)) {
        return sendJson(res, 401, { error: '未授权访问（请提供有效的 Bearer Token 或通过本机控制台访问）' });
      }

      // ---- SSE Stream ----
      if (method === 'GET' && pathname === '/api/events') {
        events.subscribe(req, res);
        return;
      }

      // ---- 0-Account Instant 5-Agent Live Sandbox Demo ----
      if (method === 'POST' && pathname === '/api/demo/run') {
        const body = await readJsonBody(req).catch(() => ({}));
        const result = startSandboxDemo({
          store,
          events,
          dispatcher,
          prompt: String(body.prompt || ''),
          preset: String(body.preset || ''),
          lang: String(body.lang || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en',
          durationMs: body.duration_ms ?? 4800,
        });
        return sendJson(res, 200, {
          ok: true,
          batch_id: result.batch_id,
          demo: true,
          batch: result.batch,
        });
      }

      // ---- Overview ----
      if (method === 'GET' && pathname === '/api/overview') {
        return sendJson(res, 200, buildOverview());
      }

      // ---- Settings & Integration ----
      if (method === 'GET' && pathname === '/api/settings') {
        const apiToken = store.getApiToken();
        const serverUrl = `http://127.0.0.1:${port}`;
        return sendJson(res, 200, {
          api_token: apiToken,
          server_url: serverUrl,
          vault_key_source: vault.keySource,
          data_dir: dataDir,
          chrome_binary: findChromeBinary(),
          same_ip_warning: store.getSetting('same_ip_warning') !== 'false',
          max_active_workers: Number(store.getSetting('max_active_workers') || 25),
          mcp_config: {
            mcpServers: {
              musehub: {
                command: process.execPath,
                args: [path.join(projectRoot, 'server', 'mcp-server.mjs')],
                env: {
                  MUSEHUB_URL: serverUrl,
                  MUSEHUB_TOKEN: apiToken,
                },
              },
            },
          },
        });
      }

      if (method === 'POST' && pathname === '/api/settings/rotate-token') {
        const token = store.rotateApiToken();
        events.disconnectAll();
        return sendJson(res, 200, { api_token: token });
      }

      // ---- Clash Verge Multi-Port Router ----
      if (method === 'GET' && pathname === '/api/clash/status') {
        return sendJson(res, 200, { clash: clash.status() });
      }

      if (method === 'GET' && pathname === '/api/clash/profiles') {
        const data = clash.listProfiles();
        return sendJson(res, 200, { ...data, clash: clash.status() });
      }

      if (method === 'POST' && pathname === '/api/clash/start') {
        const body = await readJsonBody(req);
        const st = await clash.start({
          profileUids: Array.isArray(body.profile_uids) ? body.profile_uids : [],
          nodeNames: Array.isArray(body.node_names) ? body.node_names : [],
          maxNodes: Number(body.max_nodes ?? 0),
          basePort: Number(body.base_port || 17901),
        });

        let syncedProxies = [];
        if (body.sync_to_pool !== false) {
          // Preserve existing account bindings by node name before replacing old Clash multi-port entries
          const existing = store.listProxies().filter((p) => p.notes === 'clash-multiport');
          const oldIdToNode = new Map();
          for (const old of existing) {
            const nodeName = String(old.label || '').replace(/^\[Clash:\d+\]\s*/, '').trim();
            oldIdToNode.set(old.id, nodeName);
          }
          const boundAccounts = store
            .listAccounts()
            .filter((a) => a.proxy_mode === 'pool' && a.proxy_id && oldIdToNode.has(a.proxy_id));

          const nodeToNewProxy = new Map();
          for (const m of st.mappings) {
            const norm = normalizeProxyUrl(m.socks_url);
            const created = store.createProxy({
              label: `[Clash:${m.port}] ${m.node_name}`,
              url: norm.url,
              url_masked: norm.masked,
              protocol: norm.protocol,
              notes: 'clash-multiport',
            });
            syncedProxies.push(created);
            nodeToNewProxy.set(String(m.node_name || '').trim(), created);
          }

          // Re-point accounts whose node name still exists to the new proxy BEFORE removing old rows
          for (const acc of boundAccounts) {
            const nodeName = oldIdToNode.get(acc.proxy_id);
            const replacement = nodeToNewProxy.get(nodeName);
            if (replacement) {
              pool.dropAccount(acc.id);
              store.updateAccount(acc.id, { proxyMode: 'pool', proxyId: replacement.id });
            }
          }

          // Any account still pointing to a removed node stays Fail-Closed ('pool' + proxy_id=NULL)
          for (const old of existing) {
            store.deleteProxy(old.id);
          }
        }

        let assigned = 0;
        if (body.auto_assign_accounts && syncedProxies.length > 0) {
          const accs = store.listAccounts().filter((a) => a.enabled);
          accs.forEach((acc, idx) => {
            const px = syncedProxies[idx % syncedProxies.length];
            pool.dropAccount(acc.id);
            store.updateAccount(acc.id, { proxyMode: 'pool', proxyId: px.id });
            assigned += 1;
          });
        }

        events.emit('overview.refresh', {});
        return sendJson(res, 200, { clash: st, synced_count: syncedProxies.length, assigned });
      }

      if (method === 'POST' && pathname === '/api/clash/stop') {
        clash.stop();
        events.emit('overview.refresh', {});
        return sendJson(res, 200, { clash: clash.status() });
      }

      // ---- Proxies ----
      if (method === 'GET' && pathname === '/api/proxies') {
        return sendJson(res, 200, { proxies: store.listProxies(), presets: PROXY_PRESETS, clash: clash.status() });
      }

      if (method === 'POST' && pathname === '/api/proxies/test-all') {
        const allProxies = store.listProxies();
        const limit = 6;
        let idx = 0;
        const results = [];
        const workers = Array.from({ length: Math.min(limit, allProxies.length) }, async () => {
          while (idx < allProxies.length) {
            const pxMeta = allProxies[idx++];
            const px = store.getProxySecret(pxMeta.id);
            if (!px) continue;
            try {
              const r = await pool.testProxy(px.url);
              store.updateProxyHealth(px.id, {
                status: 'ok',
                exit_ip: r.exit_ip,
                exit_region: r.exit_region,
                exit_timezone: r.exit_timezone || null,
                ip_type: r.ip_type || null,
                isp_org: r.isp_org || null,
                risk_score: r.risk_score ?? null,
                latency_ms: r.latency_ms,
              });
              results.push({ id: px.id, label: px.label, ok: true, ...r });
            } catch (err) {
              store.updateProxyHealth(px.id, { status: 'error' });
              results.push({ id: px.id, label: px.label, ok: false, error: err.message });
            }
          }
        });
        await Promise.all(workers);
        events.emit('proxies.updated', {});
        return sendJson(res, 200, { tested: results.length, ok_count: results.filter((r) => r.ok).length, results });
      }

      if (method === 'POST' && pathname === '/api/proxies/test') {
        const body = await readJsonBody(req);
        const norm = body.url ? normalizeProxyUrl(body.url, body) : null;
        const result = await pool.testProxy(norm ? norm.url : null);
        return sendJson(res, 200, { ok: true, proxy_masked: norm ? norm.masked : '直连 (Direct)', ...result });
      }

      if (method === 'POST' && pathname === '/api/proxies') {
        const body = await readJsonBody(req);
        const created = [];
        const errors = [];

        if (typeof body.bulk === 'string' && body.bulk.trim()) {
          const lines = body.bulk.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
          lines.forEach((line, idx) => {
            try {
              let label = '';
              let rawUrl = line;
              if (line.includes('|')) {
                const [l, u] = line.split('|').map((x) => x.trim());
                label = l;
                rawUrl = u;
              }
              const norm = normalizeProxyUrl(rawUrl);
              const px = store.createProxy({
                label: label || `代理-${idx + 1} (${norm.host}:${norm.port})`,
                url: norm.url,
                url_masked: norm.masked,
                protocol: norm.protocol,
              });
              created.push(px);
            } catch (err) {
              errors.push(`第 ${idx + 1} 行: ${err.message}`);
            }
          });
        } else {
          const norm = normalizeProxyUrl(body.url, { username: body.username, password: body.password });
          if (!norm) return sendJson(res, 400, { error: '请填写代理地址' });
          const px = store.createProxy({
            label: String(body.label || `${norm.host}:${norm.port}`).trim(),
            url: norm.url,
            url_masked: norm.masked,
            protocol: norm.protocol,
            notes: String(body.notes || ''),
          });
          created.push(px);
        }

        events.emit('proxies.updated', {});
        return sendJson(res, 201, { created, errors });
      }

      if (method === 'POST' && pathname === '/api/proxies/auto-assign') {
        const body = await readJsonBody(req).catch(() => ({}));
        const rawProxies = store.listProxies();
        if (rawProxies.length === 0) return sendJson(res, 400, { error: '代理池为空，请先导入代理节点' });
        const orderedProxies = interleaveProxiesByRegion(rawProxies);
        const includeMain = Boolean(body.include_main);
        const accounts = store
          .listAccounts()
          .filter((a) => a.pool_role !== 'reserve' && a.enabled && (includeMain || a.group_name !== '我的主力'));
        let assigned = 0;
        accounts.forEach((acc, idx) => {
          const px = orderedProxies[idx % orderedProxies.length];
          pool.dropAccount(acc.id);
          store.updateAccount(acc.id, { proxyMode: 'pool', proxyId: px.id });
          assigned += 1;
        });
        events.emit('overview.refresh', {});
        return sendJson(res, 200, { assigned, total_proxies: orderedProxies.length, skipped_main: !includeMain });
      }

      const proxyMatch = pathname.match(/^\/api\/proxies\/([^/]+)(\/test)?$/);
      if (proxyMatch) {
        const proxyId = decodeURIComponent(proxyMatch[1]);
        const isTest = Boolean(proxyMatch[2]);
        if (method === 'DELETE' && !isTest) {
          const ok = store.deleteProxy(proxyId);
          events.emit('proxies.updated', {});
          return sendJson(res, ok ? 200 : 404, ok ? { deleted: true } : { error: '代理不存在' });
        }
        if (method === 'POST' && isTest) {
          const px = store.getProxySecret(proxyId);
          if (!px) return sendJson(res, 404, { error: '代理不存在' });
          try {
            const resCheck = await pool.testProxy(px.url);
            store.updateProxyHealth(proxyId, {
              status: 'ok',
              exit_ip: resCheck.exit_ip,
              exit_region: resCheck.exit_region,
              exit_timezone: resCheck.exit_timezone || null,
              ip_type: resCheck.ip_type || null,
              isp_org: resCheck.isp_org || null,
              risk_score: resCheck.risk_score ?? null,
              latency_ms: resCheck.latency_ms,
            });
            events.emit('proxies.updated', {});
            return sendJson(res, 200, { ok: true, ...resCheck });
          } catch (err) {
            store.updateProxyHealth(proxyId, { status: 'error' });
            events.emit('proxies.updated', {});
            return sendJson(res, 200, { ok: false, error: err.message });
          }
        }
      }

      // ---- Accounts ----
      if (method === 'GET' && pathname === '/api/accounts') {
        const accounts = store.listAccounts().map((a) => ({ ...a, chrome: chrome.status(a.id) }));
        return sendJson(res, 200, { accounts, conflicts: detectIpConflicts(accounts) });
      }

      if (method === 'POST' && pathname === '/api/accounts') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim() || `Muse-${String(store.listAccounts().length + 1).padStart(2, '0')}`;
        let cookieNorm = null;
        if (body.cookie && String(body.cookie).trim()) {
          cookieNorm = normalizeMuseCookies(String(body.cookie));
          const dup = store.findAccountByCookieHash(cookieNorm.hash);
          if (dup && !body.allowDuplicate) {
            return sendJson(res, 409, { error: `该 Cookie 已存在于账号「${dup.name}」中，避免重复导入`, existing: dup });
          }
        }

        let proxyMode = body.proxy_mode || 'direct';
        let proxyId = body.proxy_id || null;
        let proxyUrl = null;
        let proxyMasked = null;
        if (proxyMode === 'custom' || (body.proxy_url && String(body.proxy_url).trim())) {
          const p = normalizeProxyUrl(body.proxy_url);
          if (p) {
            proxyMode = 'custom';
            proxyUrl = p.url;
            proxyMasked = p.masked;
          } else {
            proxyMode = 'direct';
          }
        } else if (proxyMode === 'pool' && !proxyId) {
          proxyMode = 'direct';
        }

        const poolRole = body.pool_role === 'reserve' ? 'reserve' : 'active';
        const acc = store.createAccount({
          name,
          group_name: String(body.group_name || (poolRole === 'reserve' ? '预备役' : '默认分组')).trim() || (poolRole === 'reserve' ? '预备役' : '默认分组'),
          tags: Array.isArray(body.tags) ? body.tags : [],
          notes: String(body.notes || ''),
          cookieHeader: cookieNorm?.header || null,
          cookieHash: cookieNorm?.hash || null,
          cookieExpiresAt: cookieNorm?.expiresAt || null,
          proxyMode: poolRole === 'reserve' && proxyMode === 'pool' && !proxyId ? 'direct' : proxyMode,
          proxyId,
          proxyUrl,
          proxyMasked,
          poolRole,
        });
        events.emit('account.updated', { account: acc });
        return sendJson(res, 201, { account: acc });
      }

      if (method === 'POST' && pathname === '/api/accounts/batch-import') {
        const body = await readJsonBody(req);
        const poolRole = body.pool_role === 'reserve' ? 'reserve' : 'active';
        const allExisting = store.listAccounts();
        const maxNumeric = allExisting.reduce((mx, a) => (/^\d+$/.test(a.name) ? Math.max(mx, parseInt(a.name, 10)) : mx), 0);
        const defaultGrp = String(body.default_group || '').trim() || (poolRole === 'reserve' ? '预备役' : '批量军团');
        const { entries, errors } = parseBatchAccounts(body.text || '', {
          defaultGroup: defaultGrp,
          startIndex: maxNumeric + 1,
        });

        // Reserve accounts stay on hold without consuming active proxy ports unless explicitly provided per line
        const proxies =
          poolRole === 'active' && body.auto_assign_proxy ? interleaveProxiesByRegion(store.listProxies()) : [];
        const created = [];
        const updated = [];
        const skipped = [];

        entries.forEach((entry, idx) => {
          try {
            let proxyMode = 'direct';
            let proxyId = null;
            let proxyUrl = null;
            let proxyMasked = null;

            if (entry.proxy) {
              const p = normalizeProxyUrl(entry.proxy);
              if (p) {
                proxyMode = 'custom';
                proxyUrl = p.url;
                proxyMasked = p.masked;
              }
            } else if (proxies.length > 0) {
              proxyMode = 'pool';
              proxyId = proxies[(maxNumeric + idx) % proxies.length].id;
            }

            const dupByHash = store.findAccountByCookieHash(entry.cookie.hash);
            const dupByEmail = !dupByHash && entry.email ? store.findAccountByEmail(entry.email) : null;
            const dup = dupByHash || dupByEmail;
            if (dup) {
              if (body.update_existing) {
                pool.dropAccount(dup.id);
                const upd = store.updateAccount(dup.id, {
                  cookieHeader: entry.cookie.header,
                  cookieHash: entry.cookie.hash,
                  cookieExpiresAt: entry.cookie.expiresAt,
                  ...(entry.email ? { muse_email: entry.email } : {}),
                  ...(entry.pickupUrl ? { pickupUrl: entry.pickupUrl } : {}),
                  status: 'idle',
                  status_detail:
                    dup.pool_role === 'reserve'
                      ? '已刷新预备役 Cookie，随时待命'
                      : '已刷新 Cookie，等待测活',
                  ...(proxyMode !== 'direct' ? { proxyMode, proxyId, proxyUrl, proxyMasked } : {}),
                });
                updated.push(upd);
              } else {
                skipped.push({
                  name: entry.name,
                  reason: dupByHash
                    ? `与已有成员「${dup.name}」Cookie 重复`
                    : `与已有成员「${dup.name}」邮箱重复（勾选覆盖更新可刷新 Cookie）`,
                });
              }
              return;
            }

            const acc = store.createAccount({
              name: entry.name,
              group_name: entry.group_name,
              notes: entry.notes,
              museEmail: entry.email || null,
              pickupUrl: entry.pickupUrl || null,
              cookieHeader: entry.cookie.header,
              cookieHash: entry.cookie.hash,
              cookieExpiresAt: entry.cookie.expiresAt,
              proxyMode,
              proxyId,
              proxyUrl,
              proxyMasked,
              poolRole,
            });
            created.push(acc);
          } catch (err) {
            errors.push(`${entry.name}: ${err.message}`);
          }
        });

        events.emit('overview.refresh', {});
        return sendJson(res, 200, { created, updated, skipped, errors, pool_role: poolRole });
      }

      if (method === 'POST' && pathname === '/api/accounts/import-cookie-ext') {
        const body = await readJsonBody(req);
        const raw = typeof body.cookies === 'string' ? body.cookies : JSON.stringify(body.cookies || []);
        const norm = normalizeMuseCookies(raw);
        const reqName = String(body.name || '').trim();
        const dup = store.findAccountByCookieHash(norm.hash);
        if (dup) {
          pool.dropAccount(dup.id);
          const acc = store.updateAccount(dup.id, {
            ...(reqName ? { name: reqName } : {}),
            cookieHeader: norm.header,
            cookieHash: norm.hash,
            cookieExpiresAt: norm.expiresAt,
            status: 'idle',
            status_detail: '已通过浏览器扩展刷新 Cookie，正在测活...',
          });
          events.emit('account.updated', { account: acc });
          checkAccountHealth(acc.id).catch(() => {});
          return sendJson(res, 200, { action: 'updated', account: acc });
        }
        // If user entered the name of an existing empty account card, fill it in-place preserving its bound proxy
        const emptyByName = reqName
          ? store.listAccounts().find((a) => a.name === reqName && !a.has_cookie)
          : null;
        if (emptyByName) {
          pool.dropAccount(emptyByName.id);
          const acc = store.updateAccount(emptyByName.id, {
            cookieHeader: norm.header,
            cookieHash: norm.hash,
            cookieExpiresAt: norm.expiresAt,
            status: 'idle',
            status_detail: '已通过浏览器扩展导入 Cookie，正在测活...',
          });
          events.emit('account.updated', { account: acc });
          checkAccountHealth(acc.id).catch(() => {});
          return sendJson(res, 200, { action: 'updated', account: acc });
        }
        const name = reqName || `Muse-${String(store.listAccounts().length + 1).padStart(2, '0')}`;
        const acc = store.createAccount({
          name,
          group_name: String(body.group_name || '浏览器导入').trim(),
          cookieHeader: norm.header,
          cookieHash: norm.hash,
          cookieExpiresAt: norm.expiresAt,
        });
        events.emit('account.updated', { account: acc });
        checkAccountHealth(acc.id).catch(() => {});
        return sendJson(res, 201, { action: 'created', account: acc });
      }

      if (method === 'POST' && pathname === '/api/accounts/detect-local') {
        const body = await readJsonBody(req).catch(() => ({}));
        const detected = await detectLocalBrowserSessions({
          projectRoot,
          env: detectLocalEnv || process.env,
        });
        const sessions = Array.isArray(detected.sessions) ? detected.sessions : [];
        if (sessions.length === 0) {
          return sendJson(res, 200, {
            ok: true,
            imported: 0,
            created: 0,
            updated: 0,
            accounts: [],
            message: 'No active muse.ai session detected in local browsers',
          });
        }

        const created = [];
        const updated = [];
        const sources = [];
        for (const sess of sessions) {
          let norm;
          try {
            norm = normalizeMuseCookies(JSON.stringify(sess.cookies || []));
          } catch {
            continue;
          }
          const srcLabel = String(sess.source || sess.browser || 'local-browser').trim();
          const browserShort = String(sess.browser || srcLabel.split(/\s+/)[0] || 'Browser').replace(/[^a-zA-Z0-9_-]/g, '');
          const dup = store.findAccountByCookieHash(norm.hash);
          if (dup) {
            pool.dropAccount(dup.id);
            const acc = store.updateAccount(dup.id, {
              cookieHeader: norm.header,
              cookieHash: norm.hash,
              cookieExpiresAt: norm.expiresAt,
              status: 'idle',
              status_detail: `Refreshed session from ${srcLabel}`,
            });
            updated.push(acc);
            sources.push(srcLabel);
            events.emit('account.updated', { account: acc });
            if (!body.skip_health_check) {
              checkAccountHealth(acc.id).catch(() => {});
            }
          } else {
            const idx = store.listAccounts().length + 1;
            const prettyBrowser = browserShort ? browserShort[0].toUpperCase() + browserShort.slice(1) : 'Local';
            const name =
              (sessions.length === 1 && String(body.name || '').trim()) ||
              `${prettyBrowser}-${String(idx).padStart(2, '0')}`;
            const acc = store.createAccount({
              name,
              group_name: String(body.group_name || 'Local Browser').trim() || 'Local Browser',
              notes: `Auto-detected from ${srcLabel}`,
              cookieHeader: norm.header,
              cookieHash: norm.hash,
              cookieExpiresAt: norm.expiresAt,
            });
            created.push(acc);
            sources.push(srcLabel);
            events.emit('account.updated', { account: acc });
            if (!body.skip_health_check) {
              checkAccountHealth(acc.id).catch(() => {});
            }
          }
        }

        const allImported = [...created, ...updated];
        if (allImported.length === 0) {
          return sendJson(res, 200, {
            ok: true,
            imported: 0,
            created: 0,
            updated: 0,
            accounts: [],
            message: 'No active muse.ai session detected in local browsers',
          });
        }

        events.emit('overview.refresh', {});
        return sendJson(res, 200, {
          ok: true,
          imported: allImported.length,
          created: created.length,
          updated: updated.length,
          sources,
          accounts: allImported,
          account: allImported[0],
          message: `Detected and imported ${allImported.length} muse.ai session(s) from ${sources.join(', ')}`,
        });
      }

      if (method === 'POST' && pathname === '/api/accounts/check-all') {
        const body = await readJsonBody(req).catch(() => ({}));
        const includeFlagged = Boolean(body.include_flagged);
        const accs = store
          .listAccounts()
          .filter((a) => a.enabled && (includeFlagged || a.status !== 'checkpoint_required'));
        const results = await Promise.all(accs.map((a) => checkAccountHealth(a.id)));
        events.emit('overview.refresh', {});
        return sendJson(res, 200, { checked: results.length, skipped_checkpoint: store.listAccounts().filter((a) => a.enabled && a.status === 'checkpoint_required').length, results });
      }

      if (method === 'POST' && pathname === '/api/accounts/bulk-demote-flagged') {
        const flagged = store
          .listAccounts()
          .filter((a) => a.pool_role !== 'reserve' && (a.status === 'checkpoint_required' || a.status === 'auth_expired'));
        const demoted = [];
        for (const acc of flagged) {
          pool.dropAccount(acc.id);
          approvalsCache.byAccount.delete(acc.id);
          const updated = store.updateAccount(acc.id, {
            pool_role: 'reserve',
            enabled: false,
            ...(acc.proxy_mode === 'pool' ? { proxyMode: 'direct' } : {}),
            status_detail: '已批量退入预备役防继续撞风控（历史工作与成片 100% 保留，可随时复活）',
          });
          demoted.push(updated);
        }
        events.emit('overview.refresh', {});
        return sendJson(res, 200, { ok: true, count: demoted.length, demoted });
      }

      // Fast parallel quota refresh across logged-in accounts (HTTP only, ~2-3s total!)
      if (method === 'POST' && pathname === '/api/accounts/refresh-quotas') {
        const body = await readJsonBody(req).catch(() => ({}));
        const includeReserve = Boolean(body.include_reserve);
        const accs = store
          .listAccounts()
          .filter((a) => a.has_cookie && (includeReserve || (a.enabled && a.pool_role !== 'reserve')));
        const concurrency = 8;
        let cursor = 0;
        const results = [];
        const workers = Array.from({ length: Math.min(concurrency, accs.length) }, async () => {
          while (cursor < accs.length) {
            const acc = accs[cursor++];
            try {
              const runtime = store.getAccountRuntime(acc.id);
              const qRes = await pool.callAccount(runtime, 'quota.check', { cookies: runtime.cookie }, { timeoutMs: 25_000 });
              if (qRes?.quota) {
                const merged = { ...(acc.quota || {}), ...qRes.quota };
                store.updateAccount(acc.id, { quota: merged });
                results.push({ id: acc.id, name: acc.name, ok: true, quota: merged });
              } else {
                results.push({ id: acc.id, name: acc.name, ok: false });
              }
            } catch (err) {
              results.push({ id: acc.id, name: acc.name, ok: false, error: err.message });
            }
          }
        });
        await Promise.all(workers);
        events.emit('overview.refresh', {});
        return sendJson(res, 200, { refreshed: results.filter((r) => r.ok).length, total: results.length, results });
      }

      // Unified Sentinel Approvals Inbox (instant cached response + 1-wave parallel scan)
      if (method === 'GET' && pathname === '/api/approvals') {
        const cachedOnly = urlObj.searchParams.get('cached') === '1';
        if (cachedOnly) {
          return sendJson(res, 200, {
            approvals: getCachedApprovals(),
            pending_inputs: collectPendingInputs(),
            cached: true,
            scanning: approvalsCache.scanning,
            scanned_at: approvalsCache.lastScannedAt,
            duration_ms: approvalsCache.lastDurationMs,
          });
        }
        const force = urlObj.searchParams.get('force') === '1';
        const result = await scanAllApprovals({ force });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/approvals/decide-batch') {
        const body = await readJsonBody(req);
        const items = Array.isArray(body.items) ? body.items : [];
        const decision = body.decision || 'allow_once';
        const results = [];
        await Promise.all(
          items.map(async (it) => {
            try {
              const runtime = store.getAccountRuntime(it.account_id);
              const r = await pool.callAccount(
                runtime,
                'approvals.decide',
                {
                  cookies: runtime.cookie,
                  vm_id: runtime.vm_id,
                  approval_id: it.approval_id,
                  decision,
                  allow_always_scope: it.allow_always_scope,
                  message_revision: it.message_revision,
                },
                { timeoutMs: 25_000 }
              );
              removeCachedApproval(it.account_id, it.approval_id);
              results.push({ ok: true, account_id: it.account_id, approval_id: it.approval_id, ...r });
            } catch (err) {
              results.push({ ok: false, account_id: it.account_id, approval_id: it.approval_id, error: err.message });
            }
          })
        );
        events.emit('approvals.synced', {
          approvals: getCachedApprovals(),
          pending_inputs: collectPendingInputs(),
          scanned_at: approvalsCache.lastScannedAt,
          duration_ms: approvalsCache.lastDurationMs,
        });
        return sendJson(res, 200, { decided: results.filter((r) => r.ok).length, results });
      }

      // Single account sub-routes
      const accMatch = pathname.match(/^\/api\/accounts\/([^/]+)(?:\/(.*))?$/);
      if (accMatch) {
        const accountId = decodeURIComponent(accMatch[1]);
        const sub = accMatch[2] || '';

        if (!sub && method === 'GET') {
          const acc = store.getAccountPublic(accountId);
          if (!acc) return sendJson(res, 404, { error: '账号不存在' });
          return sendJson(res, 200, { account: { ...acc, chrome: chrome.status(accountId) } });
        }

        if (!sub && method === 'PATCH') {
          const body = await readJsonBody(req);
          const patch = {};
          if ('name' in body) patch.name = body.name;
          if ('group_name' in body) patch.group_name = body.group_name;
          if ('notes' in body) patch.notes = body.notes;
          if ('tags' in body) patch.tags = body.tags;
          if ('pool_role' in body) patch.pool_role = body.pool_role === 'reserve' ? 'reserve' : 'active';
          if ('enabled' in body) patch.enabled = Boolean(body.enabled);
          if ('active_session_id' in body) patch.active_session_id = body.active_session_id;

          if (body.cookie && String(body.cookie).trim()) {
            const norm = normalizeMuseCookies(String(body.cookie));
            patch.cookieHeader = norm.header;
            patch.cookieHash = norm.hash;
            patch.cookieExpiresAt = norm.expiresAt;
            pool.dropAccount(accountId);
          }

          if ('proxy_mode' in body || 'proxy_url' in body || 'proxy_id' in body) {
            const mode = body.proxy_mode || (body.proxy_url ? 'custom' : body.proxy_id ? 'pool' : 'direct');
            patch.proxyMode = mode;
            if (mode === 'pool') {
              patch.proxyId = body.proxy_id || null;
            } else if (mode === 'custom') {
              if (body.proxy_url && String(body.proxy_url).trim()) {
                const p = normalizeProxyUrl(body.proxy_url);
                patch.proxyUrl = p.url;
                patch.proxyMasked = p.masked;
              }
            }
            pool.dropAccount(accountId);
          }

          const updated = store.updateAccount(accountId, patch);
          if (!updated) return sendJson(res, 404, { error: '账号不存在' });
          events.emit('account.updated', { account: updated });
          return sendJson(res, 200, { account: updated });
        }

        if (!sub && method === 'DELETE') {
          pool.dropAccount(accountId);
          const removeProfile = urlObj.searchParams.get('removeProfile') !== '0';
          if (removeProfile) chrome.removeProfileData(accountId);
          else chrome.close(accountId);
          const ok = store.deleteAccount(accountId);
          events.emit('overview.refresh', {});
          return sendJson(res, ok ? 200 : 404, ok ? { deleted: true } : { error: '账号不存在' });
        }

        if (sub === 'check' && method === 'POST') {
          const result = await checkAccountHealth(accountId);
          return sendJson(res, 200, result);
        }

        if (sub === 'promote' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const acc = store.getAccountPublic(accountId);
          if (!acc) return sendJson(res, 404, { error: '账号不存在' });

          const patch = {
            pool_role: 'active',
            enabled: true,
            group_name:
              body.group_name || (acc.group_name === '预备役' ? '批量军团' : acc.group_name),
            status_detail: '已从预备役转正入编',
          };

          // Auto-assign a free (or least-used) region-interleaved proxy from pool if currently direct
          if (body.auto_assign_proxy !== false && acc.proxy_mode === 'direct') {
            const ordered = interleaveProxiesByRegion(store.listProxies());
            if (ordered.length > 0) {
              const usedCounts = new Map();
              for (const a of store.listAccounts()) {
                if (a.pool_role !== 'reserve' && a.enabled && a.proxy_id) {
                  usedCounts.set(a.proxy_id, (usedCounts.get(a.proxy_id) || 0) + 1);
                }
              }
              const chosen = [...ordered].sort(
                (x, y) => (usedCounts.get(x.id) || 0) - (usedCounts.get(y.id) || 0)
              )[0];
              if (chosen) {
                patch.proxyMode = 'pool';
                patch.proxyId = chosen.id;
              }
            }
          }

          pool.dropAccount(accountId);
          const updated = store.updateAccount(accountId, patch);
          events.emit('overview.refresh', {});
          return sendJson(res, 200, { ok: true, account: updated });
        }

        if (sub === 'demote' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const acc = store.getAccountPublic(accountId);
          if (!acc) return sendJson(res, 404, { error: '账号不存在' });

          const patch = {
            pool_role: 'reserve',
            enabled: false,
            status_detail: '已退居预备役（历史任务与成片完整保留）',
          };
          if (body.release_proxy !== false && acc.proxy_mode === 'pool') {
            patch.proxyMode = 'direct';
          }
          pool.dropAccount(accountId);
          const updated = store.updateAccount(accountId, patch);
          events.emit('overview.refresh', {});
          return sendJson(res, 200, { ok: true, account: updated });
        }

        if (sub === 'replace-with-reserve' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const oldAcc = store.getAccountPublic(accountId);
          if (!oldAcc) return sendJson(res, 404, { error: '原账号不存在' });

          const all = store.listAccounts();
          const reserve = body.reserve_id
            ? all.find((a) => a.id === body.reserve_id && a.pool_role === 'reserve')
            : all.find((a) => a.pool_role === 'reserve' && a.has_cookie && a.status !== 'auth_expired');
          if (!reserve) {
            return sendJson(res, 400, { error: '预备役里暂无可用成员，请先向「预备役」批量导入备份号' });
          }

          const oldRuntime = store.getAccountRuntime(accountId);
          const promotePatch = {
            pool_role: 'active',
            enabled: true,
            group_name: oldAcc.group_name === '预备役' ? '批量军团' : oldAcc.group_name,
            status_detail: `已顶替「${oldAcc.name}」入编，继承原独立线路`,
          };
          if (oldAcc.proxy_mode === 'pool' && oldAcc.proxy_id) {
            promotePatch.proxyMode = 'pool';
            promotePatch.proxyId = oldAcc.proxy_id;
          } else if (oldAcc.proxy_mode === 'custom' && oldRuntime?.proxy_url) {
            promotePatch.proxyMode = 'custom';
            promotePatch.proxyUrl = oldRuntime.proxy_url;
            promotePatch.proxyMasked = oldAcc.proxy_masked;
          }

          pool.dropAccount(accountId);
          pool.dropAccount(reserve.id);
          const retired = store.updateAccount(accountId, {
            pool_role: 'reserve',
            enabled: false,
            proxyMode: 'direct',
            status_detail: `已退役退入预备役（由「${reserve.name}」顶替 · 历史工作全部保留）`,
          });
          const promoted = store.updateAccount(reserve.id, promotePatch);
          events.emit('overview.refresh', {});
          return sendJson(res, 200, { ok: true, retired, promoted });
        }

        if (sub === 'revive-info' && method === 'POST') {
          const rt = store.getAccountRuntime(accountId);
          if (!rt) return sendJson(res, 404, { error: '账号不存在' });
          const locale = inferLocaleForAccount(rt);
          return sendJson(res, 200, {
            account: {
              id: rt.id,
              name: rt.name,
              group_name: rt.group_name,
              status: rt.status,
              status_detail: rt.status_detail,
              email: rt.muse_email || '',
              has_pickup_url: Boolean(rt.pickup_url),
              pickup_url: rt.pickup_url || '',
              proxy_mode: rt.proxy_mode,
              proxy_id: rt.proxy_id,
              proxy_masked: rt.proxy_masked,
              ip_type: rt.ip_type,
              exit_region: rt.exit_region,
              exit_timezone: rt.exit_timezone,
              locale,
            },
          });
        }

        if (sub === 'revive' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime) return sendJson(res, 404, { error: '账号不存在' });
          // Optional clean proxy swap right before opening Chrome for revival
          if (body.proxy_id) {
            pool.dropAccount(accountId);
            store.updateAccount(accountId, { proxyMode: 'pool', proxyId: body.proxy_id });
          } else if (body.proxy_url && String(body.proxy_url).trim()) {
            const p = normalizeProxyUrl(body.proxy_url);
            pool.dropAccount(accountId);
            store.updateAccount(accountId, { proxyMode: 'custom', proxyUrl: p.url, proxyMasked: p.masked });
          }
          const freshRuntime = store.getAccountRuntime(accountId);
          const info = await chrome.launch(freshRuntime, {
            captureCookies: true,
            injectExistingCookies: Boolean(freshRuntime.cookie),
            skipInitialHash: freshRuntime.cookie_hash || null,
            closeAfterCapture: Boolean(body.close_after_capture),
            prefillEmail: freshRuntime.muse_email || '',
            targetUrl: body.target_url || 'https://muse.ai/',
            onCaptured: async (norm) => {
              pool.dropAccount(accountId);
              store.updateAccount(accountId, {
                cookieHeader: norm.header,
                cookieHash: norm.hash,
                cookieExpiresAt: norm.expiresAt,
                pool_role: 'active',
                enabled: true,
                status: 'idle',
                status_detail: '已捕获验证后新登录态，正在复测复活…',
              });
              const r = await checkAccountHealth(accountId);
              if (r.ok) {
                events.emit('account.revived', { account_id: accountId, account_name: freshRuntime.name });
              }
            },
            onReviveProbe: async () => {
              const r = await checkAccountHealth(accountId);
              if (r.ok) {
                store.updateAccount(accountId, { pool_role: 'active', enabled: true });
                events.emit('overview.refresh', {});
              }
              return Boolean(r.ok);
            },
          });
          return sendJson(res, 200, { ok: true, ...info });
        }

        if ((sub === 'chrome/login' || sub === 'chrome/open') && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime) return sendJson(res, 404, { error: '账号不存在' });
          const captureCookies = sub === 'chrome/login';
          const info = await chrome.launch(runtime, {
            captureCookies,
            closeAfterCapture: Boolean(body.close_after_capture),
            targetUrl: body.target_url || '',
            onCaptured: async (norm) => {
              pool.dropAccount(accountId);
              store.updateAccount(accountId, {
                cookieHeader: norm.header,
                cookieHash: norm.hash,
                cookieExpiresAt: norm.expiresAt,
                status: 'idle',
                status_detail: '已自动捕获 Muse 登录态，正在测活...',
              });
              await checkAccountHealth(accountId);
            },
          });
          return sendJson(res, 200, { ok: true, ...info });
        }

        if (sub === 'chrome/close' && method === 'POST') {
          return sendJson(res, 200, { closed: chrome.close(accountId) });
        }

        if (sub === 'sessions' && method === 'GET') {
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(runtime, 'sessions.list', {
            cookies: runtime.cookie,
            vm_id: runtime.vm_id,
          });
          return sendJson(res, 200, data);
        }

        if (sub === 'sessions' && method === 'POST') {
          const body = await readJsonBody(req);
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(runtime, 'session.start', {
            cookies: runtime.cookie,
            vm_id: runtime.vm_id,
            title: body.title || '新对话',
          });
          return sendJson(res, 201, data);
        }

        if (sub === 'messages' && method === 'GET') {
          const sessionId = urlObj.searchParams.get('session_id') || '';
          const sync = urlObj.searchParams.get('sync') === '1';
          if (sync) {
            const runtime = store.getAccountRuntime(accountId);
            if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
            const live = await pool.callAccount(runtime, 'chat.history', {
              cookies: runtime.cookie,
              vm_id: runtime.vm_id,
              session_id: sessionId || null,
              limit: 30,
            });
            return sendJson(res, 200, { source: 'live', messages: live.messages || [] });
          }
          return sendJson(res, 200, { source: 'local', messages: store.listMessages(accountId, sessionId, 100) });
        }

        if (sub === 'chat' && method === 'POST') {
          const body = await readJsonBody(req, 64 * 1024 * 1024);
          const hasAtt = Array.isArray(body.attachments) && body.attachments.length > 0;
          const prompt = String(body.prompt || '').trim() || (hasAtt ? '请阅读并分析我上传的附件内容。' : '');
          if (!prompt) return sendJson(res, 400, { error: '消息和附件不能同时为空' });
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号尚未登录，请先导入 Cookie 或 Chrome 登录' });

          const sessionId = body.session_id || '';
          const chatMediaDir = path.join(dataDir, 'chat-media', accountId);
          fs.mkdirSync(chatMediaDir, { recursive: true, mode: 0o700 });

          // Optional base64 uploaded file/document/image attachments (up to 8)
          const attachments = [];
          if (Array.isArray(body.attachments)) {
            for (const att of body.attachments.slice(0, 8)) {
              if (!att?.data_base64 || !att?.filename) continue;
              const ext = path.extname(String(att.filename)).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
              const safeStem = path.basename(String(att.filename), path.extname(String(att.filename))).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'file';
              const safeName = `${Date.now()}_${attachments.length}_${safeStem}${ext}`;
              const dest = path.join(chatMediaDir, safeName);
              fs.writeFileSync(dest, Buffer.from(att.data_base64, 'base64'));
              attachments.push({ local_path: dest, filename: att.filename, mime: att.mime || '' });
            }
          }

          const displayPrompt = attachments.length
            ? `${prompt}\n[已附文件：${attachments.map((a) => a.filename).join('、')}]`
            : prompt;
          const userMsg = store.addMessage({ accountId, sessionId, role: 'user', text: displayPrompt });
          events.emit('chat.message', { account_id: accountId, message: userMsg });
          store.updateAccount(accountId, { status: 'busy', status_detail: '单号对话中...' });
          events.emit('account.updated', { account: store.getAccountPublic(accountId) });

          try {
            const resChat = await pool.callAccount(
              runtime,
              'chat.send',
              {
                cookies: runtime.cookie,
                vm_id: runtime.vm_id,
                node_id: runtime.node_id,
                prompt,
                session_id: sessionId || null,
                use_isolated_thread: Boolean(body.use_isolated_thread),
                wait_seconds: Number(body.wait_seconds || 240),
                download_media: body.download_media !== false,
                media_dir: chatMediaDir,
                attachments,
              },
              {
                timeoutMs: (Number(body.wait_seconds || 240) + 60) * 1000,
                onProgress: (prog) => {
                  events.emit('chat.progress', { account_id: accountId, stage: prog.stage, message: prog.message });
                },
              }
            );

            const media = (resChat.media || []).map((m) => ({
              ...m,
              url: m.filename ? `/api/chat-media/${encodeURIComponent(accountId)}/${encodeURIComponent(m.filename)}` : null,
            }));

            const assistantMsg = store.addMessage({
              accountId,
              sessionId: resChat.session_id || sessionId,
              role: 'assistant',
              seq: resChat.reply_seq || null,
              text: resChat.reply_text || '',
              media,
            });
            store.updateAccount(accountId, {
              status: 'online',
              status_detail: '就绪',
              vm_id: resChat.vm_id || runtime.vm_id,
              last_used_at: nowIso(),
            });
            events.emit('chat.message', { account_id: accountId, message: assistantMsg });
            events.emit('account.updated', { account: store.getAccountPublic(accountId) });
            return sendJson(res, 200, { ok: true, message: assistantMsg, commentary: resChat.commentary || [] });
          } catch (err) {
            store.updateAccount(accountId, {
              status: err.code === 'AUTH_EXPIRED' ? 'auth_expired' : err.code === 'PROXY_ERROR' ? 'proxy_error' : 'error',
              status_detail: err.message,
            });
            events.emit('account.updated', { account: store.getAccountPublic(accountId) });
            return sendJson(res, 500, { error: err.message, code: err.code || 'CHAT_ERROR' });
          }
        }

        if (sub === 'approvals' && method === 'GET') {
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(runtime, 'approvals.list', {
            cookies: runtime.cookie,
            vm_id: runtime.vm_id,
          });
          return sendJson(res, 200, data);
        }

        const decideMatch = sub.match(/^approvals\/([^/]+)\/decide$/);
        if (decideMatch && method === 'POST') {
          const approvalId = decodeURIComponent(decideMatch[1]);
          const body = await readJsonBody(req);
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(runtime, 'approvals.decide', {
            cookies: runtime.cookie,
            vm_id: runtime.vm_id,
            approval_id: approvalId,
            decision: body.decision || 'allow_once',
            allow_always_scope: body.allow_always_scope,
            message_revision: body.message_revision,
          });
          removeCachedApproval(accountId, approvalId);
          events.emit('approvals.synced', {
            approvals: getCachedApprovals(),
            pending_inputs: collectPendingInputs(),
            scanned_at: approvalsCache.lastScannedAt,
            duration_ms: approvalsCache.lastDurationMs,
          });
          return sendJson(res, 200, data);
        }

        if (sub === 'computer' && method === 'GET') {
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(runtime, 'computer.context', {
            cookies: runtime.cookie,
            vm_id: runtime.vm_id,
          });
          return sendJson(res, 200, data);
        }

        if (sub === 'credentials-capture' && method === 'POST') {
          const body = await readJsonBody(req);
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(
            runtime,
            'credentials.capture',
            {
              cookies: runtime.cookie,
              vm_id: runtime.vm_id,
              page_url: body.page_url || '',
              capture_authorization: body.capture_authorization || '',
              session_id: body.session_id || '',
              username: body.username || '',
              password: body.password || '',
              verification_code: body.verification_code || '',
              persist: body.persist !== false,
            },
            { timeoutMs: 30_000 }
          );
          // Mark this Secure Input Card resolved in the owning task so the badge drops immediately and never resurrects on sync
          if (body.task_id) {
            const task = store.getTask(body.task_id);
            if (task && (!task.account_id || task.account_id === accountId) && Array.isArray(task.pending_inputs)) {
              const cardKey = body.capture_authorization || body.page_url || '';
              const nextResolved = Array.isArray(task.resolved_input_ids) ? [...task.resolved_input_ids] : [];
              if (cardKey && !nextResolved.includes(cardKey)) nextResolved.push(cardKey);
              const remaining = task.pending_inputs.filter(
                (c) => (body.capture_authorization ? c.id !== body.capture_authorization : c.page_url !== body.page_url)
              );
              const updated = store.updateTask(task.id, {
                pending_inputs: remaining,
                resolved_input_ids: nextResolved,
                has_secure_input: remaining.length > 0,
              });
              events.emit('task.updated', { batch_id: task.batch_id, task: updated });
            }
          }
          // Optionally also save to local AES-256-GCM encrypted Prefill Vault for 1-click prefill next time
          if (body.save_to_prefill && (body.username || body.password) && body.page_url) {
            try {
              const host = new URL(body.page_url).hostname.replace(/^www\./, '');
              store.savePrefill({
                label: body.prefill_label || host,
                domain_pattern: host,
                username: body.username || '',
                password: body.password || '',
              });
            } catch {
              // ignore invalid URL
            }
          }
          events.emit('approvals.changed', { account_id: accountId });
          events.emit('overview.refresh', {});
          return sendJson(res, 200, { ok: true, ...data });
        }

        const snapMatch = sub.match(/^browser-snapshot\/([^/]+)$/);
        if (snapMatch && method === 'GET') {
          const actionId = decodeURIComponent(snapMatch[1]);
          const runtime = store.getAccountRuntime(accountId);
          if (!runtime || !runtime.cookie) return sendJson(res, 400, { error: '账号未登录' });
          const data = await pool.callAccount(
            runtime,
            'browser.snapshot',
            { cookies: runtime.cookie, vm_id: runtime.vm_id, action_id: actionId },
            { timeoutMs: 25_000 }
          );
          const buf = Buffer.from(data.data_base64, 'base64');
          res.writeHead(200, {
            'Content-Type': data.mime || 'image/jpeg',
            'Cache-Control': 'private, max-age=60',
          });
          res.end(buf);
          return;
        }
      }

      // ---- Batches / Task Dispatch ----
      if (method === 'GET' && pathname === '/api/batches') {
        return sendJson(res, 200, { batches: store.listBatches(50) });
      }

      if (method === 'POST' && pathname === '/api/batches') {
        const body = await readJsonBody(req, 64 * 1024 * 1024);
        const batch = dispatcher.submit({
          title: body.title || '',
          mode: body.mode || 'broadcast',
          promptTemplate: body.prompt_template ?? body.prompt ?? '',
          items: body.items || [],
          accountIds: Array.isArray(body.account_ids) ? body.account_ids : null,
          captainAccountId: body.captain_account_id || null,
          captainMaxRounds: body.captain_max_rounds ?? 1,
          captainConfirmPlan: Boolean(body.captain_confirm_plan),
          staggerSeconds: Number(body.stagger_seconds ?? 0),
          maxConcurrency: Number(body.max_concurrency ?? 0),
          useIsolatedThread: body.use_isolated_thread !== false,
          downloadMedia: body.download_media !== false,
          expectMedia: Boolean(body.expect_media),
          attachments: Array.isArray(body.attachments) ? body.attachments : [],
          waitSeconds: Number(body.wait_seconds || (body.expect_media ? 480 : 240)),
          allowDirectBatch: Boolean(body.allowDirectBatch || body.allow_direct_batch),
          dryRun: Boolean(body.dry_run),
        });
        if (body.dry_run) return sendJson(res, 200, batch);
        if (body.wait) {
          const completed = await dispatcher.waitForBatch(batch.id, (Number(body.wait_seconds || 240) + 240) * 1000);
          return sendJson(res, 200, { batch: completed });
        }
        return sendJson(res, 201, { batch });
      }

      const batchMatch = pathname.match(/^\/api\/batches\/([^/]+)(?:\/(.*))?$/);
      if (batchMatch) {
        const batchId = decodeURIComponent(batchMatch[1]);
        const sub = batchMatch[2] || '';
        if (!sub && method === 'GET') {
          const b = store.getBatch(batchId);
          if (!b) return sendJson(res, 404, { error: '批次不存在' });
          return sendJson(res, 200, { batch: b });
        }
        if (!sub && method === 'DELETE') {
          if (!/^bat_[0-9a-f]+$/i.test(batchId)) {
            return sendJson(res, 400, { error: '无效的批次 ID 格式' });
          }
          const ok = store.deleteBatch(batchId);
          if (!ok) return sendJson(res, 404, { error: '批次不存在' });
          const mediaDir = safePathInside(path.join(dataDir, 'media'), batchId);
          if (mediaDir) {
            fs.rmSync(mediaDir, { recursive: true, force: true });
          }
          return sendJson(res, 200, { deleted: true });
        }
        if (sub === 'cancel' && method === 'POST') {
          const b = dispatcher.cancelBatch(batchId);
          if (!b) return sendJson(res, 404, { error: '批次不存在' });
          return sendJson(res, 200, { batch: b });
        }
        if (sub === 'retry' && method === 'POST') {
          const b = await dispatcher.retryFailed(batchId);
          return sendJson(res, 200, { batch: b });
        }
        if (sub === 'followup' && method === 'POST') {
          const body = await readJsonBody(req, 64 * 1024 * 1024);
          const result = await dispatcher.followupBatch(batchId, {
            taskIds: Array.isArray(body.task_ids) ? body.task_ids : [],
            prompt: body.prompt || '',
            attachments: Array.isArray(body.attachments) ? body.attachments : [],
            expectMedia: Boolean(body.expect_media),
          });
          return sendJson(res, 200, result);
        }
        if (sub === 'captain/approve' && method === 'POST') {
          const b = await dispatcher.approveCaptainPlan(batchId);
          return sendJson(res, 200, { batch: b });
        }
        if (sub === 'captain/takeover' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const b = await dispatcher.takeoverBatchWithCaptain(batchId, {
            captainAccountId: body.captain_account_id || null,
            maxRounds: body.max_rounds ?? 1,
          });
          return sendJson(res, 200, { batch: b });
        }
        if (sub === 'captain/synthesize' && method === 'POST') {
          const b = await dispatcher.resynthesizeCaptainBatch(batchId);
          return sendJson(res, 200, { batch: b });
        }
        if (sub === 'sync' && method === 'POST') {
          const body = await readJsonBody(req).catch(() => ({}));
          const result = await dispatcher.syncBatchLatest(batchId, {
            taskIds: Array.isArray(body.task_ids) ? body.task_ids : [],
          });
          return sendJson(res, 200, result);
        }
        if (sub === 'export' && method === 'GET') {
          const fmt = urlObj.searchParams.get('format') || 'md';
          const starredOnly = urlObj.searchParams.get('starred') === '1';
          const b = store.getBatch(batchId);
          if (!b) return sendJson(res, 404, { error: '批次不存在' });
          if (fmt === 'json') {
            const payload = starredOnly ? { ...b, tasks: (b.tasks || []).filter((t) => t.starred) } : b;
            res.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Disposition': `attachment; filename="${batchId}${starredOnly ? '-starred' : ''}.json"`,
            });
            res.end(JSON.stringify(payload, null, 2));
            return;
          }
          const md = dispatcher.exportBatchMarkdown(batchId, { starredOnly });
          res.writeHead(200, {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Content-Disposition': `attachment; filename="${batchId}${starredOnly ? '-starred' : ''}.md"`,
          });
          res.end(md);
          return;
        }
      }

      // ---- Single Task Control (Follow-up / Rerun / Sync / Cancel / Star) ----
      const taskAdjMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/(followup|rerun|sync|cancel|star)$/);
      if (method === 'POST' && taskAdjMatch) {
        const taskId = decodeURIComponent(taskAdjMatch[1]);
        const action = taskAdjMatch[2];
        if (action === 'star') {
          const body = await readJsonBody(req).catch(() => ({}));
          const cur = store.getTask(taskId);
          if (!cur) return sendJson(res, 404, { error: '任务不存在' });
          const nextVal = 'starred' in body ? Boolean(body.starred) : !cur.starred;
          const updated = store.updateTask(taskId, { starred: nextVal });
          events.emit('task.updated', { batch_id: updated.batch_id, task: updated });
          return sendJson(res, 200, { task: updated });
        }
        if (action === 'cancel') {
          const task = await dispatcher.cancelSingleTask(taskId);
          return sendJson(res, 200, { task });
        }
        if (action === 'sync') {
          const result = await dispatcher.syncSingleTask(taskId, { wake: true });
          return sendJson(res, 200, result);
        }
        const body = await readJsonBody(req, 64 * 1024 * 1024);
        const hasAtt = Array.isArray(body.attachments) && body.attachments.length > 0;
        if (action === 'followup' && !String(body.prompt || '').trim() && !hasAtt) {
          return sendJson(res, 400, { error: '请输入追问指令或附加文件' });
        }
        const task = await dispatcher.adjustSingleTask(taskId, {
          prompt: body.prompt || '',
          keepSession: action === 'followup',
          attachments: Array.isArray(body.attachments) ? body.attachments : [],
          expectMedia: Boolean(body.expect_media),
        });
        return sendJson(res, 200, { task });
      }

      // ---- Encrypted Local Prefill Vault ----
      if (method === 'GET' && pathname === '/api/prefills') {
        return sendJson(res, 200, { prefills: store.listPrefills() });
      }
      if (method === 'POST' && pathname === '/api/prefills') {
        const body = await readJsonBody(req);
        const pf = store.savePrefill({
          id: body.id || null,
          label: body.label || '',
          domain_pattern: body.domain_pattern || '',
          username: body.username || '',
          password: body.password || '',
          notes: body.notes || '',
        });
        events.emit('overview.refresh', {});
        return sendJson(res, 201, { prefill: pf });
      }
      const pfMatch = pathname.match(/^\/api\/prefills\/([^/]+)(\/reveal)?$/);
      if (pfMatch) {
        const pfId = decodeURIComponent(pfMatch[1]);
        const isReveal = Boolean(pfMatch[2]);
        if (method === 'POST' && isReveal) {
          const data = store.revealPrefill(pfId);
          if (!data) return sendJson(res, 404, { error: '预填档案不存在' });
          return sendJson(res, 200, { prefill: data });
        }
        if (method === 'DELETE' && !isReveal) {
          const ok = store.deletePrefill(pfId);
          events.emit('overview.refresh', {});
          return sendJson(res, ok ? 200 : 404, ok ? { deleted: true } : { error: '预填档案不存在' });
        }
      }

      // ---- Prompt & Quick-Reply Presets ----
      if (method === 'GET' && pathname === '/api/presets') {
        return sendJson(res, 200, { prompt_presets: store.listPromptPresets() });
      }
      if (method === 'POST' && pathname === '/api/presets') {
        const body = await readJsonBody(req);
        const preset = store.createPromptPreset({
          kind: body.kind || 'dispatch',
          title: body.title || '',
          body: body.body || '',
          expect_media: Boolean(body.expect_media),
          anti_question: body.anti_question !== false,
        });
        events.emit('overview.refresh', {});
        return sendJson(res, 201, { preset });
      }
      const preDelMatch = pathname.match(/^\/api\/presets\/([^/]+)$/);
      if (method === 'DELETE' && preDelMatch) {
        const ok = store.deletePromptPreset(decodeURIComponent(preDelMatch[1]));
        events.emit('overview.refresh', {});
        return sendJson(res, ok ? 200 : 404, ok ? { deleted: true } : { error: '模板不存在' });
      }

      // ---- Media File Serving ----
      const serveMediaFile = (filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        const isSafeInline = SAFE_INLINE_MEDIA_EXTS.has(ext);
        const headers = {
          'Content-Type': isSafeInline ? (MIME_TYPES[ext] || 'application/octet-stream') : 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        };
        if (!isSafeInline) {
          const safeName = path.basename(filePath).replace(/["\\\r\n]/g, '_');
          headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
        }
        res.writeHead(200, headers);
        fs.createReadStream(filePath).pipe(res);
      };

      const mediaMatch = pathname.match(/^\/api\/media\/([^/]+)\/([^/]+)\/([^/]+)$/);
      if (method === 'GET' && mediaMatch) {
        const [, bId, tId, fname] = mediaMatch.map(decodeURIComponent);
        const filePath = safePathInside(path.join(dataDir, 'media'), bId, tId, fname);
        if (!filePath || !fs.existsSync(filePath)) return sendJson(res, 404, { error: '文件不存在' });
        serveMediaFile(filePath);
        return;
      }

      const chatMediaMatch = pathname.match(/^\/api\/chat-media\/([^/]+)\/([^/]+)$/);
      if (method === 'GET' && chatMediaMatch) {
        const [, accId, fname] = chatMediaMatch.map(decodeURIComponent);
        const filePath = safePathInside(path.join(dataDir, 'chat-media'), accId, fname);
        if (!filePath || !fs.existsSync(filePath)) return sendJson(res, 404, { error: '文件不存在' });
        serveMediaFile(filePath);
        return;
      }

      sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` });
    } catch (err) {
      const status = err.status || 400;
      sendJson(res, status, { error: err.message || '服务器内部错误', code: err.code });
    }
  });

  function shutdown() {
    events.close();
    clash.stop();
    pool.shutdown();
    chrome.shutdown();
    store.close();
    server.close();
  }

  return {
    server,
    vault,
    store,
    pool,
    chrome,
    clash,
    dispatcher,
    events,
    get uiSessionToken() {
      return getUiSessionToken();
    },
    shutdown,
  };
}

// Start directly when executed as main module
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.MUSEHUB_PORT || 4321);
  const app = createMuseHubApp({ port });

  app.server.listen(port, '127.0.0.1', () => {
    console.log(`\n  缪缪世家 · 本地多账号指挥台已启动`);
    console.log(`  控制面板: http://127.0.0.1:${port}`);
    console.log(`  凭据加密: AES-256-GCM (${app.vault.keySource})`);
    console.log(`  网络隔离: 仅监听 127.0.0.1 · 零遥测 · 零外部依赖\n`);
  });

  const onStop = () => {
    app.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);
}
