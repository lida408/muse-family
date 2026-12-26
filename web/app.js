/**
 * 缪缪世家 · Refined Claude-style Frontend Controller
 * Features: Live Muse quota/token gauges, batch video/image creation + media gallery,
 * unified Sentinel approvals inbox, compact 22+ member selector popover.
 */
import { icon, stripLeadingEmoji, stripAllEmoji, presetIconName } from './icons.js';

const UI_TOKEN = document.querySelector('meta[name="musehub-token"]')?.content || '';

const state = {
  view: 'home', // home | batch | chat | members | approvals | settings
  accounts: [],
  proxies: [],
  presets: [],
  conflicts: { conflicts: [], conflictedAccountIds: [] },
  workers: { total_workers: 0, busy_workers: 0 },
  batches: [],
  activeBatchId: null,
  activeBatch: null,
  batchDisplayMode: 'compact', // compact | full | gallery
  batchTriageFilter: 'all', // all | waiting | running | done | failed
  selectedBatchTasks: new Set(),
  expandedBatchTasks: new Set(),
  inlineReplyTaskId: null,
  batchReplyAttachments: [],
  batchReplyExpectMedia: false,
  memberRoleTab: 'active', // active | reserve | all
  taskProgress: new Map(),
  taskApprovalFlags: new Set(),
  selectedMembers: new Set(),
  dispatchMode: 'broadcast',
  captainAccountId: null,
  captainMaxRounds: 1,
  captainConfirmPlan: false,
  homeMediaMode: false,
  homeAntiQuestion: true,
  homeAttachments: [],
  chatAccountId: null,
  chatSessionId: '',
  chatMessages: [],
  chatAttachments: [],
  approvals: [],
  approvalsScannedAt: 0,
  approvalsScanning: false,
  approvalsDurationMs: 0,
  pendingInputs: [],
  prefills: [],
  promptPresets: [],
  activeSecureCard: null,
  focusQueueIds: [],
  focusQueueIdx: 0,
  focusQueueHandled: new Set(),
  reviveAccountId: null,
  reviveInfo: null,
  reviveSuccess: false,
  settings: null,
  clashStatus: null,
  clashProfiles: [],
  noticeDismissed: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const AVATAR_PALETTES = [
  { bg: 'rgba(201,100,66,0.13)', fg: '#C96442' },
  { bg: 'rgba(43,107,79,0.13)', fg: '#2B6B4F' },
  { bg: 'rgba(139,92,60,0.14)', fg: '#8B5C3C' },
  { bg: 'rgba(71,98,132,0.14)', fg: '#476284' },
  { bg: 'rgba(147,91,126,0.14)', fg: '#935B7E' },
  { bg: 'rgba(161,98,7,0.13)', fg: '#A16207' },
];

function avatarStyle(name = '') {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const p = AVATAR_PALETTES[h % AVATAR_PALETTES.length];
  return `background:${p.bg};color:${p.fg}`;
}

function initialChar(name = '缪') {
  const s = String(name || '缪').trim();
  if (/^\d{1,3}$/.test(s)) return s;
  return s ? s[0] : '缪';
}

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function maskIp(ip) {
  if (!ip) return '';
  const s = String(ip).trim();
  if (s.includes('.')) {
    const p = s.split('.');
    if (p.length === 4) return `${p[0]}.*.*.${p[3]}`;
  }
  return '***';
}

function shortRegion(acc) {
  const txt = `${acc.exit_region || ''} ${acc.proxy_masked || ''}`;
  for (const r of ['美国', '日本', '新加坡', '台湾', '英国', '德国', '香港', '韩国']) {
    if (txt.includes(r)) return r;
  }
  if (/US|Los Angeles/i.test(txt)) return '美国';
  if (/JP|Tokyo/i.test(txt)) return '日本';
  if (/SG|Singapore/i.test(txt)) return '新加坡';
  if (/TW|Taipei/i.test(txt)) return '台湾';
  if (/GB|UK|London/i.test(txt)) return '英国';
  if (/DE|Germany/i.test(txt)) return '德国';
  return acc.proxy_mode === 'direct' ? '主出口' : '';
}

function ipPurityBadge(ipType, riskScore = null) {
  if (ipType === 'residential') return `<span class="tag-chip ip-res" title="干净住宅 / 静态 ISP IP，适合长期养号">${icon('home', 'ic-xs')}<span>住宅/ISP</span></span>`;
  if (ipType === 'mobile') return `<span class="tag-chip ip-res" title="移动蜂窝网络 IP">${icon('smartphone', 'ic-xs')}<span>移动网络</span></span>`;
  if (ipType === 'datacenter') {
    const scoreTxt = typeof riskScore === 'number' ? ` · 风险${riskScore}` : '';
    return `<span class="tag-chip ip-dc" title="机房 / 云主机 / 共享代理 IP，容易触发 Meta 安全复核">${icon('building', 'ic-xs')}<span>机房/高风控${scoreTxt}</span></span>`;
  }
  return '';
}

function isReserveAccount(acc) {
  return acc?.pool_role === 'reserve' || acc?.enabled === false;
}

function isFlaggedAccount(acc) {
  return acc?.status === 'checkpoint_required' || acc?.status === 'auth_expired';
}

function getTokenTag(acc) {
  const tags = Array.isArray(acc.tags) ? acc.tags : [];
  return tags[0] || '';
}

function parseBonusTokensYi(acc) {
  const lbl = String(acc?.quota?.topup_label || '');
  const m = lbl.match(/\(([\d.]+)\s*([BMK])\s*tokens?\s*left\)/i);
  if (m) {
    const val = parseFloat(m[1]);
    const unit = m[2].toUpperCase();
    const yi = unit === 'B' ? val * 10 : unit === 'M' ? val / 100 : val / 100000;
    if (yi >= 0.1) {
      const clean = Number.isInteger(yi) ? String(yi) : yi.toFixed(1).replace(/\.0$/, '');
      return { yi, label: `${clean}亿` };
    }
  }
  return null;
}

function formatTotalYi(accounts) {
  const sum = accounts.reduce((acc, a) => acc + (parseBonusTokensYi(a)?.yi || 0), 0);
  if (sum <= 0) return null;
  return Number.isInteger(sum) ? `${sum} 亿` : `${sum.toFixed(1).replace(/\.0$/, '')} 亿`;
}

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function api(method, url, body = null) {
  const resp = await fetch(url, {
    method,
    headers: {
      'X-MuseHub-Token': UI_TOKEN,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!resp.ok) {
    if (resp.status === 401 && !window.__miumiuReloading) {
      window.__miumiuReloading = true;
      toast('控制台令牌已更新，正在自动刷新页面…', 'err');
      setTimeout(() => window.location.reload(), 600);
    }
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

const STATUS_LABELS = {
  online: '在线就绪',
  idle: '已登录',
  busy: '执行中',
  checkpoint_required: '需安全复核',
  needs_login: '待登录',
  auth_expired: '登录失效',
  proxy_error: '代理异常',
  vm_unavailable: 'VM 唤醒中',
  error: '异常',
  queued: '排队中',
  running: '进行中',
  completed: '已完成',
  partial: '部分完成',
  failed: '失败',
  cancelled: '已取消',
};

// ---- Theme ----

function initTheme() {
  const saved = localStorage.getItem('miumiu_theme') || 'light';
  document.documentElement.dataset.theme = saved;
  $('#btn-theme-toggle').innerHTML = saved === 'dark' ? `${icon('sun', 'ic-xs')}<span>暖纸</span>` : `${icon('moon', 'ic-xs')}<span>深色</span>`;
}

$('#btn-theme-toggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('miumiu_theme', next);
  $('#btn-theme-toggle').innerHTML = next === 'dark' ? `${icon('sun', 'ic-xs')}<span>暖纸</span>` : `${icon('moon', 'ic-xs')}<span>深色</span>`;
});

// ---- Navigation ----

function switchView(view) {
  state.view = view;
  $('#member-popover')?.classList.add('hidden');
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  $$('.side-link').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'settings') {
    loadSettings().catch(() => {});
    if (state.clashProfiles.length === 0) scanClashProfiles().catch(() => {});
  }
  if (view === 'approvals') {
    // Paint immediately in 0ms from cached approvals + local Secure Input Cards,
    // then refresh silently in the background only if cache is stale!
    renderApprovals();
    const age = state.approvalsScannedAt ? Date.now() - state.approvalsScannedAt : Infinity;
    if (age > 45_000) {
      refreshApprovals({ force: false, silent: true }).catch(() => {});
    }
  }
  renderInterventionBanner();
  renderSidebarLists();
}

$$('.side-link').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
$('#btn-new-dispatch').addEventListener('click', () => {
  state.activeBatchId = null;
  switchView('home');
  $('#home-prompt').focus();
});

$$('#settings-subtabs .subtab-btn').forEach((btn) =>
  btn.addEventListener('click', () => {
    const t = btn.dataset.subtab;
    $$('#settings-subtabs .subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    $$('.subtab-pane').forEach((p) => p.classList.toggle('active', p.id === `subtab-${t}`));
    if (t === 'mcp') loadSettings().catch(() => {});
  })
);

// Close member popover when clicking outside
document.addEventListener('click', (e) => {
  const pop = $('#member-popover');
  if (!pop || pop.classList.contains('hidden')) return;
  if (!e.target.closest('.popover-anchor')) pop.classList.add('hidden');
});

// ---- Data Loading ----

async function refreshOverview() {
  const data = await api('GET', '/api/overview');
  state.accounts = data.accounts || [];
  state.proxies = data.proxies || [];
  state.presets = data.presets || [];
  state.conflicts = data.conflicts || { conflicts: [], conflictedAccountIds: [] };
  state.workers = data.workers || { total_workers: 0, busy_workers: 0 };
  state.batches = data.batches || [];
  state.clashStatus = data.clash || null;
  state.prefills = data.prefills || [];
  state.promptPresets = data.prompt_presets || [];
  if (Array.isArray(data.approvals)) {
    state.approvals = data.approvals;
  }
  if (data.approvals_scanned_at) {
    state.approvalsScannedAt = data.approvals_scanned_at;
  }
  if (Array.isArray(data.pending_inputs)) {
    state.pendingInputs = data.pending_inputs;
  }
  updateApprovalBadge();

  const activeAccounts = state.accounts.filter((a) => !isReserveAccount(a));
  const reserveAccounts = state.accounts.filter((a) => isReserveAccount(a));
  $('#nav-acc-count').textContent = reserveAccounts.length
    ? `${activeAccounts.length}+${reserveAccounts.length}`
    : activeAccounts.length;

  const usable = activeAccounts.filter((a) => a.has_cookie && !isFlaggedAccount(a));
  const activeIds = new Set(usable.map((a) => a.id));
  if (state.selectedMembers.size === 0 && usable.length > 0) {
    // Default to selecting healthy batch fleet first (keeps main accounts safe & skips flagged accounts!)
    const batchOnly = usable.filter((a) => a.group_name !== '我的主力');
    (batchOnly.length > 0 ? batchOnly : usable).forEach((a) => state.selectedMembers.add(a.id));
  } else {
    for (const id of [...state.selectedMembers]) {
      if (!activeIds.has(id)) state.selectedMembers.delete(id);
    }
  }

  renderInterventionBanner();
  renderNoticePill();
  renderHomeWorkbench();
  renderSidebarLists();
  renderMembers();
  renderProxies();
  renderPrefillsAndPresets();
  renderClashPanel();

  if (state.view === 'batch' && state.activeBatchId) {
    await loadBatchDetail(state.activeBatchId);
  }
}

async function loadBatchDetail(batchId, { resetSelection = false } = {}) {
  if (!batchId) return;
  const switchingBatch = state.activeBatchId !== batchId;
  state.activeBatchId = batchId;
  try {
    const { batch } = await api('GET', `/api/batches/${encodeURIComponent(batchId)}`);
    state.activeBatch = batch;
    if (switchingBatch || resetSelection) {
      state.batchDisplayMode = (batch.tasks || []).length >= 5 ? 'compact' : 'full';
      state.batchTriageFilter = 'all';
      state.selectedBatchTasks.clear();
      state.expandedBatchTasks.clear();
      state.inlineReplyTaskId = null;
    } else {
      const validIds = new Set((batch.tasks || []).map((t) => t.id));
      for (const id of [...state.selectedBatchTasks]) {
        if (!validIds.has(id)) state.selectedBatchTasks.delete(id);
      }
    }
    renderBatchDetail();
    renderBatchReplyDock();
    renderSidebarLists();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function updateApprovalsSyncMeta() {
  const el = $('#approvals-sync-meta');
  if (!el) return;
  if (state.approvalsScanning) {
    el.innerHTML = `<span style="color:var(--accent);font-weight:500;display:inline-flex;align-items:center;gap:6px">${icon('refresh', 'ic-xs ic-spin')}<span>后台全员并行同步中（当前列表可立即操作，无需等待）…</span></span>`;
    return;
  }
  if (state.approvalsScannedAt > 0) {
    const secAgo = Math.max(0, Math.round((Date.now() - state.approvalsScannedAt) / 1000));
    const agoTxt = secAgo < 5 ? '刚刚' : secAgo < 60 ? `${secAgo} 秒前` : `${Math.floor(secAgo / 60)} 分钟前`;
    const durTxt = state.approvalsDurationMs ? ` · 耗时 ${(state.approvalsDurationMs / 1000).toFixed(1)}s` : '';
    el.textContent = `上次全员同步：${agoTxt}${durTxt}（切换本页秒开命中缓存，有新审批实时推送）`;
    return;
  }
  el.textContent = '审批一键放行；安全输入卡直接在当前页面弹窗内经 Noise 加密通道直达该号云端保险库，无需新开窗口';
}

async function refreshApprovals({ force = false, silent = false } = {}) {
  const btn = $('#btn-approvals-refresh');
  state.approvalsScanning = true;
  updateApprovalsSyncMeta();
  if (btn && !silent) {
    btn.disabled = true;
    btn.textContent = '并行重扫中…';
  }
  try {
    const data = await api('GET', `/api/approvals${force ? '?force=1' : ''}`);
    state.approvals = data.approvals || [];
    state.pendingInputs = data.pending_inputs || [];
    if (data.scanned_at) state.approvalsScannedAt = data.scanned_at;
    if (typeof data.duration_ms === 'number') state.approvalsDurationMs = data.duration_ms;
    updateApprovalBadge();
    renderApprovals();
    if (force && !silent) {
      const sec = ((data.duration_ms || 0) / 1000).toFixed(1);
      toast(`全员并行扫描完成（${sec}s）：${state.approvals.length} 条审批 · ${state.pendingInputs.length} 张安全输入卡`);
    }
  } catch (err) {
    if (!silent) toast(`拉取待处理队列失败：${err.message}`, 'err');
  } finally {
    state.approvalsScanning = false;
    updateApprovalsSyncMeta();
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${icon('refresh', 'ic-xs')}<span>立即重扫</span>`;
    }
  }
}

function updateApprovalBadge() {
  const b = $('#nav-approval-count');
  const n = state.approvals.length + state.pendingInputs.length;
  b.textContent = n;
  b.classList.toggle('hidden', n === 0);
  document.title = n > 0 ? `(${n}) 缪缪世家` : '缪缪世家';
  renderInterventionBanner();
}

function renderInterventionBanner() {
  const el = $('#intervention-banner');
  if (!el) return;
  const apN = state.approvals.length;
  const inN = state.pendingInputs.length;
  const total = apN + inN;
  if (total === 0 || state.view === 'approvals') {
    el.classList.add('hidden');
    return;
  }
  const segs = [];
  if (apN > 0) segs.push(`${apN} 条云电脑审批`);
  if (inN > 0) segs.push(`${inN} 张安全输入卡待原位预填`);
  el.classList.remove('hidden');
  el.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:7px">${icon('bell', 'ic-accent')}<strong>待人工介入：</strong><span>${segs.join(' · ')}</span></span>
    <button type="button" class="btn-warm-primary btn-sm" id="btn-banner-goto-approvals"><span>立即处理</span>${icon('arrowRight', 'ic-xs')}</button>
  `;
  $('#btn-banner-goto-approvals')?.addEventListener('click', () => switchView('approvals'));
}

function renderSecuritySnippets(reveal = false) {
  const s = state.settings;
  if (!s) return;
  const displayTok = reveal ? s.api_token : 'mh_••••••••••••••••••••••••（点「显示」或直接点「复制」）';
  const maskedMcp = JSON.parse(JSON.stringify(s.mcp_config));
  if (!reveal && maskedMcp?.mcpServers?.musehub?.env) {
    maskedMcp.mcpServers.musehub.env.MUSEHUB_TOKEN = '<MUSEHUB_TOKEN_MASKED>';
  }
  $('#sec-mcp-config').textContent = JSON.stringify(maskedMcp, null, 2);
  $('#sec-curl-example').textContent =
`curl -X POST ${s.server_url}/api/batches \\
  -H "Authorization: Bearer ${displayTok}" \\
  -H "Content-Type: application/json" \\
  -d '{"mode":"shard","prompt_template":"帮我分析：{{item}}","items":["选题A","选题B"],"wait":true}'`;
}

async function loadSettings() {
  const s = await api('GET', '/api/settings');
  state.settings = s;
  $('#sec-api-token').value = s.api_token || '';
  $('#sec-api-token').type = 'password';
  $('#btn-toggle-token').textContent = '显示';
  renderSecuritySnippets(false);

  $('#security-audit-list').innerHTML = `
    <li><strong>监听范围</strong>：仅监听本机 <code>127.0.0.1</code>，防跨站 CSRF 校验。</li>
    <li><strong>凭据加密</strong>：Cookie 与代理密码采用 <code>AES-256-GCM</code> 加密，主密钥托管于 <code>${esc(s.vault_key_source)}</code>。</li>
    <li><strong>隔离架构</strong>：每位成员独立 Python 子进程 + 独立 Chrome <code>user-data-dir</code> + 强制远程代理 DNS 与防 WebRTC 泄漏。</li>
    <li><strong>Fail-Closed 代理</strong>：绑定独立代理后节点断线绝不回退直连，防止串 IP。</li>
    <li><strong>零黑盒</strong>：前后端 <strong>0 第三方 npm 依赖</strong>，无遥测、无闭源模块、无远程热更新。</li>
    <li><strong>数据目录</strong>：<code>${esc(s.data_dir)}</code></li>
  `;
}

// ---- Rendering ----

function renderNoticePill() {
  const el = $('#notice-pill');
  const warnings = (state.conflicts.conflicts || []).filter((c) => c.severity === 'high' || c.severity === 'medium');
  if (warnings.length === 0 || state.noticeDismissed) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `
    <span>温和提醒：${warnings.map((w) => esc(w.message)).join('； ')}</span>
    <span style="display:flex;gap:8px;align-items:center">
      <button class="text-btn" id="btn-notice-go">分配代理</button>
      <button class="icon-close" id="btn-notice-close" title="收起">${icon('x', 'ic-xs')}</button>
    </span>
  `;
  $('#btn-notice-go')?.addEventListener('click', () => switchView('settings'));
  $('#btn-notice-close')?.addEventListener('click', () => {
    state.noticeDismissed = true;
    el.classList.add('hidden');
  });
}

function summarizeSelection(ready) {
  const chosen = ready.filter((a) => state.selectedMembers.has(a.id));
  if (chosen.length === 0) return '未选成员';
  if (chosen.length === ready.length) return `全部成员 (${chosen.length})`;
  const groups = [...new Set(chosen.map((a) => a.group_name))];
  if (groups.length === 1) {
    const groupTotal = ready.filter((a) => a.group_name === groups[0]).length;
    if (chosen.length === groupTotal) return `${groups[0]} (${chosen.length})`;
  }
  if (chosen.length <= 2) return chosen.map((a) => a.name).join(' · ');
  return `已选 ${chosen.length} 位`;
}

function renderHomeWorkbench() {
  const ready = state.accounts.filter((a) => !isReserveAccount(a) && a.has_cookie && !isFlaggedAccount(a));
  const flaggedCount = state.accounts.filter((a) => !isReserveAccount(a) && isFlaggedAccount(a)).length;
  const reserveCount = state.accounts.filter((a) => isReserveAccount(a)).length;
  $('#hero-greeting').textContent = '缪缪世家';

  const quotas = ready.map((a) => a.quota?.remaining_percent).filter((n) => typeof n === 'number');
  const totalYi = formatTotalYi(ready);
  const yiPart = totalYi ? ` · 可用赠额 ${totalYi} Token` : '';
  const avgQ = quotas.length ? ` · 平均周余量 ${Math.round(quotas.reduce((s, x) => s + x, 0) / quotas.length)}%` : '';
  const flaggedPart = flaggedCount ? ` · 已熔断保护 ${flaggedCount} 位待复活` : '';
  const reservePart = reserveCount ? ` · 预备役 ${reserveCount} 位待命` : '';
  const groupCounts = [...new Set(ready.map((a) => a.group_name))]
    .map((g) => `${g} ${ready.filter((a) => a.group_name === g).length} 位`)
    .join(' / ');
  $('#hero-subtitle').textContent =
    ready.length > 0
      ? `健康可派 ${ready.length} 位（${groupCounts}）${yiPart}${avgQ}${flaggedPart}${reservePart}`
      : '前往「家族成员」一键复活或导入第一位成员';

  $('#member-trigger-label').textContent = summarizeSelection(ready);

  // Render popover content cleanly
  const groups = [...new Set(ready.map((a) => a.group_name).filter(Boolean))];
  const quickEl = $('#pop-group-actions');
  quickEl.innerHTML =
    groups
      .map((g) => {
        const cnt = ready.filter((a) => a.group_name === g).length;
        return `<button type="button" class="group-pill" data-pop-group="${esc(g)}">只选${esc(g)} (${cnt})</button>`;
      })
      .join('') +
    `<button type="button" class="group-pill" data-pop-high="1">高额度 &gt;30%</button>` +
    `<button type="button" class="group-pill" data-pop-all="all">全选</button>` +
    `<button type="button" class="group-pill" data-pop-all="none">清空</button>`;

  const gridEl = $('#pop-member-grid');
  gridEl.innerHTML = ready
    .map((a) => {
      const sel = state.selectedMembers.has(a.id) ? 'selected' : '';
      const q = a.quota?.remaining_percent;
      const bonus = parseBonusTokensYi(a);
      const rightTxt = bonus
        ? `${bonus.label}${typeof q === 'number' ? ` · ${q}%` : ''}`
        : typeof q === 'number'
          ? `${q}%`
          : shortRegion(a);
      return `
        <button type="button" class="pop-chip ${sel}" data-pop-member="${esc(a.id)}" title="${esc(a.name)} · ${esc(a.group_name)} · ${esc(shortRegion(a))}">
          <span class="pop-chip-name"><span class="side-dot online"></span>${esc(a.name)}</span>
          <span class="pop-chip-q">${esc(rightTxt)}</span>
        </button>
      `;
    })
    .join('');

  // Render Captain Mode selector (defaults to first main/online account)
  const capSel = $('#home-captain-select');
  if (capSel && ready.length > 0) {
    if (!state.captainAccountId || !ready.some((a) => a.id === state.captainAccountId)) {
      const defCap = ready.find((a) => a.group_name === '我的主力' || a.group_name === 'Main') || ready[0];
      state.captainAccountId = defCap?.id || null;
    }
    capSel.innerHTML = ready
      .map((a) => `<option value="${esc(a.id)}">${esc(a.name)}（${esc(a.group_name)}）</option>`)
      .join('');
    if (state.captainAccountId) capSel.value = state.captainAccountId;
  }
  $('#home-captain-bar')?.classList.toggle('hidden', state.dispatchMode !== 'captain');

  // Render attached files/documents/images
  renderAttachBar($('#home-attach-bar'), state.homeAttachments, 'data-rm-att');

  // Render real-time Pre-Flight Guard bar
  const preBar = $('#home-preflight-bar');
  if (preBar) {
    const isCaptain = state.dispatchMode === 'captain';
    const capAcc = isCaptain ? ready.find((a) => a.id === state.captainAccountId) : null;
    const chosen = ready.filter((a) => state.selectedMembers.has(a.id) && (!isCaptain || a.id !== state.captainAccountId));
    const hasMain = chosen.some((a) => a.group_name === '我的主力');
    const hasBatch = chosen.some((a) => a.group_name !== '我的主力');
    const modeTxt = isCaptain
      ? `由队长「${esc(capAcc?.name || '主力队长')}」带队指挥`
      : state.dispatchMode === 'broadcast'
        ? '并发给'
        : state.dispatchMode === 'shard'
          ? '分片并发给'
          : '自动挑高额给';
    const flags = [];
    if ($('#home-opt-isolated')?.checked) flags.push('隔离旁聊');
    const maxConc = Number($('#home-opt-max-conc')?.value || 0);
    if (maxConc > 0 && chosen.length > maxConc) flags.push(`限并发 ${maxConc}`);
    const stagOn = $('#home-opt-stagger')?.checked;
    const stagSec = Number($('#home-opt-stagger-sec')?.value || 3);
    if (stagOn && stagSec > 0 && chosen.length >= 2) flags.push(`错峰 ${stagSec}s`);
    if (state.homeMediaMode) flags.push('等待成片');
    if (isCaptain) {
      flags.push(`巡检 ${state.captainMaxRounds} 轮`);
      if (state.captainConfirmPlan) flags.push('先审计划再发兵');
      else flags.push('全自动统筹命名并执行');
    } else if (state.homeAntiQuestion) {
      flags.push('防反问直出');
    }
    if (state.homeAttachments.length) flags.push(`附 ${state.homeAttachments.length} 文件`);
    preBar.innerHTML = `
      <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">${icon('shieldCheck', 'ic-xs ic-accent')}<span>发射前确认：${modeTxt} <strong class="tnum" style="color:var(--ink)">${chosen.length}</strong> 位${isCaptain ? '执行队员' : `（${esc(summarizeSelection(ready))}）`} · ${flags.join(' · ')}</span></span>
      ${
        hasMain && hasBatch
          ? `<span class="preflight-warn">${icon('alertTriangle', 'ic-xs')}<span>队员混含主力号</span><button type="button" class="text-btn" id="btn-drop-main-preflight" style="color:var(--warn);text-decoration:underline">剔除主力</button></span>`
          : ''
      }
    `;
    $('#btn-drop-main-preflight')?.addEventListener('click', () => {
      for (const a of ready) {
        if (a.group_name === '我的主力') state.selectedMembers.delete(a.id);
      }
      renderHomeWorkbench();
      toast('已从本次执行队员中剔除「我的主力」组');
    });
  }

  // Render dynamic Dispatch Prompt Presets (with unified SVG icons)
  const startersEl = $('#home-starters');
  if (startersEl) {
    const disPresets = state.promptPresets.filter((p) => p.kind === 'dispatch');
    startersEl.innerHTML =
      disPresets
        .map(
          (p) =>
            `<button type="button" class="starter-chip" data-preset-id="${esc(p.id)}">${icon(presetIconName(p.title), 'ic-xs ic-accent')}<span>${esc(stripLeadingEmoji(p.title))}</span></button>`
        )
        .join('') +
      `<button type="button" class="starter-chip" data-save-current-preset="1" style="border-style:dashed">${icon('plus', 'ic-xs')}<span>存当前为模板</span></button>`;
  }
}

function fileIconFor(name = '', mime = '') {
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(name)) return icon('image', 'ic-xs');
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(name)) return icon('film', 'ic-xs');
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg)$/i.test(name)) return icon('music', 'ic-xs');
  if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return icon('archive', 'ic-xs');
  if (/\.(xlsx?|csv|tsv)$/i.test(name)) return icon('table', 'ic-xs');
  if (/\.(pptx?|key)$/i.test(name)) return icon('slides', 'ic-xs');
  return icon('file', 'ic-xs');
}

function formatFileSize(bytes = 0) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readFilesToAttachments(fileList, currentList) {
  const incoming = [...(fileList || [])];
  const next = [...currentList];
  let totalBytes = next.reduce((s, f) => s + (f.bytes || 0), 0);
  for (const f of incoming) {
    if (next.length >= 8) {
      toast('单次最多附加 8 个文件', 'err');
      break;
    }
    if (totalBytes + f.size > 42 * 1024 * 1024) {
      toast(`文件总大小超过 42 MB，已跳过：${f.name}`, 'err');
      continue;
    }
    const buf = await f.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    totalBytes += f.size;
    next.push({ filename: f.name, mime: f.type || '', bytes: f.size, data_base64: btoa(bin) });
  }
  return next;
}

function renderAttachBar(barEl, list, attrName) {
  if (!barEl) return;
  if (list.length === 0) {
    barEl.classList.add('hidden');
    barEl.innerHTML = '';
    return;
  }
  barEl.classList.remove('hidden');
  barEl.innerHTML = list
    .map(
      (f, i) =>
        `<span class="attach-chip">${fileIconFor(f.filename, f.mime)} <span>${esc(f.filename)}</span>${f.bytes ? ` <span class="muted">(${formatFileSize(f.bytes)})</span>` : ''} <button type="button" ${attrName}="${i}" title="移除">${icon('x', 'ic-xs')}</button></span>`
    )
    .join('');
}

function renderSidebarLists() {
  const qEl = $('#side-quick-members');
  const activeOnly = state.accounts.filter((a) => !isReserveAccount(a));
  if (activeOnly.length === 0) {
    qEl.innerHTML = `<div class="muted small" style="padding:4px 10px">暂无正式成员</div>`;
  } else {
    qEl.innerHTML = activeOnly
      .map((a) => {
        const dotCls = a.status === 'online' || a.status === 'idle' ? 'online' : a.status === 'busy' ? 'busy' : a.has_cookie ? 'err' : '';
        const act = state.view === 'chat' && state.chatAccountId === a.id ? 'active' : '';
        const q = a.quota?.remaining_percent;
        const bonus = parseBonusTokensYi(a);
        const meta = bonus
          ? `${bonus.label} · ${typeof q === 'number' ? `${q}%` : ''}`
          : typeof q === 'number'
            ? `${q}%`
            : shortRegion(a);
        return `
          <button class="side-item ${act}" data-quick-chat="${esc(a.id)}">
            <span class="side-dot ${dotCls}"></span>
            <span class="side-item-label">${esc(a.name)}</span>
            ${meta ? `<span class="side-item-meta">${esc(meta)}</span>` : ''}
          </button>
        `;
      })
      .join('');
  }

  const bEl = $('#side-recent-batches');
  if (state.batches.length === 0) {
    bEl.innerHTML = `<div class="muted small" style="padding:4px 10px">还没有派单记录</div>`;
  } else {
    bEl.innerHTML = state.batches
      .slice(0, 20)
      .map((b) => {
        const act = state.view === 'batch' && state.activeBatchId === b.id ? 'active' : '';
        const dotCls = b.status === 'completed' ? 'online' : b.status === 'running' || b.status === 'queued' ? 'busy' : 'err';
        const cleanTitle = stripLeadingEmoji(b.title);
        const capMark = b.mode === 'captain' || b.captain_state ? icon('crown', 'ic-xs ic-accent') : '';
        return `
          <button class="side-item ${act}" data-open-batch="${esc(b.id)}" title="${esc(cleanTitle)}">
            <span class="side-dot ${dotCls}"></span>
            ${capMark}
            <span class="side-item-label">${esc(cleanTitle)}</span>
          </button>
        `;
      })
      .join('');
  }
}

const WAITING_DECISION_RE =
  /(请确认|只问你这一次|只确认这一次|选完|你选|选一个|点下面|请告诉我|先停在这里|下一步你想|请明确告诉我|你确认一下|需要你补|差你补|安全输入卡|安全输入框|选项里选)/;

function classifyTask(t) {
  if (t.status === 'running' || t.status === 'queued') {
    return {
      key: 'running',
      label: t.status === 'queued' ? '排队中' : '执行中',
      ico: t.status === 'queued' ? 'clock' : 'activity',
      cls: 'st-running',
    };
  }
  if (t.status === 'failed' || t.status === 'cancelled') {
    return {
      key: 'failed',
      label: t.status === 'cancelled' ? '已中止' : '失败',
      ico: t.status === 'cancelled' ? 'stopCircle' : 'xCircle',
      cls: 'st-failed',
    };
  }
  if (Array.isArray(t.choices) && t.choices.length > 0) {
    return { key: 'waiting', label: '等你拍板 · 有选项', ico: 'clock', cls: 'st-waiting' };
  }
  if (t.has_secure_input) {
    return { key: 'waiting', label: '需安全输入', ico: 'lock', cls: 'st-waiting' };
  }
  const reply = String(t.reply_text || '').trim();
  const tail = reply.slice(-180);
  if (/[？?]\s*$/.test(tail) || WAITING_DECISION_RE.test(reply)) {
    return { key: 'waiting', label: '等你拍板', ico: 'clock', cls: 'st-waiting' };
  }
  return { key: 'done', label: '已交差', ico: 'checkCircle', cls: 'st-completed' };
}

function getTaskTurns(t) {
  if (Array.isArray(t.turns) && t.turns.length > 0) return t.turns;
  const turns = [];
  if (t.prompt) turns.push({ role: 'user', text: t.prompt });
  if (t.reply_text || (t.choices && t.choices.length)) {
    turns.push({ role: 'assistant', text: t.reply_text || '', choices: t.choices || [], media: t.media || [] });
  }
  return turns;
}

function renderChoicesHtml(taskId, choices) {
  if (!Array.isArray(choices) || choices.length === 0) return '';
  return choices
    .map(
      (w) => `
      <div class="choice-strip">
        ${(w.options || [])
          .map((opt) => {
            const picked = w.selected === opt ? 'picked' : '';
            return `<button type="button" class="choice-pill ${picked}" data-choice-task="${esc(taskId)}" data-choice-text="${esc(opt)}">${icon(picked ? 'check' : 'circleDot', 'ic-xs')}<span>${esc(opt)}</span></button>`;
          })
          .join('')}
      </div>
    `
    )
    .join('');
}

function renderBatchReplyDock() {
  const dock = $('#batch-reply-dock');
  const b = state.activeBatch;
  if (!dock) return;
  if (!b || !(b.tasks || []).length) {
    dock.classList.add('hidden');
    return;
  }
  dock.classList.remove('hidden');

  const tasks = b.tasks || [];
  const waitingCount = tasks.filter((t) => classifyTask(t).key === 'waiting').length;
  const selCount = state.selectedBatchTasks.size;
  const statusEl = $('#batch-dock-status');
  if (selCount > 0) {
    const names = tasks
      .filter((t) => state.selectedBatchTasks.has(t.id))
      .map((t) => t.account_name)
      .slice(0, 6)
      .join('、');
    statusEl.innerHTML = `已勾选 <strong class="tnum" style="color:var(--accent)">${selCount}</strong> 位成员（${esc(names)}${selCount > 6 ? ' 等' : ''}）· 统一追问将保留各自上下文`;
  } else {
    statusEl.textContent =
      waitingCount > 0
        ? `当前有 ${waitingCount} 位成员正在等你拍板——点右侧「勾选全部等你拍板」即可一句统一回话`
        : '勾选上方任意卡片，即可向多位成员同时续聊或纠偏（保留各自原有上下文）';
  }
  const waitBtn = $('#btn-dock-pick-waiting');
  if (waitBtn) waitBtn.innerHTML = `${icon('clock', 'ic-xs')}<span>勾选全部「等你拍板」 (${waitingCount})</span>`;
  const sendBtn = $('#btn-batch-reply-send');
  if (sendBtn) sendBtn.innerHTML = `${icon('arrowUp', 'ic-xs')}<span>${selCount > 0 ? `统一追问 (${selCount})` : '统一追问'}</span>`;
  renderAttachBar($('#batch-reply-attach-bar'), state.batchReplyAttachments, 'data-rm-batch-att');

  // Render quick follow-up chips above the group reply composer
  const qrEl = $('#batch-quick-replies');
  if (qrEl) {
    const fPresets = state.promptPresets.filter((p) => p.kind === 'followup');
    qrEl.innerHTML = fPresets
      .map(
        (p) =>
          `<button type="button" class="quick-reply-chip" data-quick-reply-id="${esc(p.id)}" title="${esc(p.body)}">${icon(presetIconName(p.title), 'ic-xs ic-accent')}<span>${esc(stripLeadingEmoji(p.title))}</span></button>`
      )
      .join('');
  }
}

function approvalBelongsToTask(ap, task) {
  if (!ap || !task || ap.account_id !== task.account_id) return false;
  if (!ap.session_id || !task.session_id) return false;
  return ap.session_id === task.session_id;
}

function getBatchApprovals(tasks) {
  const taskList = Array.isArray(tasks) ? tasks : [];
  return state.approvals.filter((ap) => taskList.some((t) => approvalBelongsToTask(ap, t)));
}

function isDomainPatternMatch(host, pattern) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  const p = String(pattern || '').trim().toLowerCase().replace(/^www\./, '');
  if (!h || !p) return false;
  return h === p || h.endsWith('.' + p);
}

function renderBatchDetail() {
  const root = $('#batch-detail-root');
  const b = state.activeBatch;
  if (!b) {
    root.innerHTML = `<div class="empty-soft">在左侧选择一条任务记录，或点击「+ 新建派单」。</div>`;
    renderBatchReplyDock();
    return;
  }

  const tasks = b.tasks || [];
  const pct = b.total_tasks > 0 ? Math.round(((b.completed_tasks + b.failed_tasks) / b.total_tasks) * 100) : 0;
  const isActive = b.status === 'running' || b.status === 'queued';
  const modeLabel =
    b.mode === 'captain'
      ? `队长带队（${b.captain_state?.captain_name || '队长'}）`
      : b.mode === 'broadcast'
        ? '并发派单'
        : b.mode === 'shard'
          ? '分片并发'
          : '挑高额空闲';

  const counts = { all: tasks.length, waiting: 0, running: 0, done: 0, failed: 0, starred: 0, unhandled: 0 };
  const batchApprovals = getBatchApprovals(tasks);
  const batchApprovalByTask = new Map();
  for (const t of tasks) {
    const matched = batchApprovals.filter((ap) => approvalBelongsToTask(ap, t));
    if (matched.length > 0) batchApprovalByTask.set(t.id, matched);
  }

  const triaged = tasks.map((t) => {
    const tr = classifyTask(t);
    counts[tr.key] += 1;
    if (t.starred) counts.starred += 1;
    const hasAp = (batchApprovalByTask.get(t.id) || []).length > 0;
    const isUnhandled = hasAp || tr.key === 'waiting' || tr.key === 'failed' || (tr.key === 'done' && !t.starred);
    if (isUnhandled) counts.unhandled += 1;
    return { task: t, triage: tr, hasAp, isUnhandled };
  });

  const visibleTasks =
    state.batchTriageFilter === 'all'
      ? triaged
      : state.batchTriageFilter === 'starred'
        ? triaged.filter((x) => x.task.starred)
        : state.batchTriageFilter === 'unhandled'
          ? triaged.filter((x) => x.isUnhandled)
          : triaged.filter((x) => x.triage.key === state.batchTriageFilter);

  const focusCandidates = triaged.filter((x) => x.hasAp || x.triage.key === 'waiting' || x.triage.key === 'failed');
  const textWaitingTasks = triaged.filter(
    (x) => x.triage.key === 'waiting' && !x.hasAp && !(x.task.pending_inputs || []).length && !x.task.has_secure_input
  );

  const allMedia = [];
  for (const t of tasks) {
    for (const m of t.media || []) {
      if (m.url && !m.error) allMedia.push({ ...m, account_name: t.account_name, task_id: t.id });
    }
  }

  const galleryHtml =
    allMedia.length === 0
      ? `<div class="warm-card empty-soft">当前批次暂无下载完成的图片或视频成片。</div>`
      : `<div class="gallery-grid">${allMedia
          .map((m) => {
            const src = `${m.url}?token=${encodeURIComponent(UI_TOKEN)}`;
            const preview =
              m.kind === 'video'
                ? `<video src="${src}" controls preload="metadata"></video>`
                : m.kind === 'image'
                  ? `<img src="${src}" loading="lazy" />`
                  : `<div class="empty-soft">${icon('file', 'ic-md')} <span>${esc(m.filename)}</span></div>`;
            return `
              <div class="gallery-card">
                ${preview}
                <div class="gallery-meta">
                  <strong>${esc(m.account_name)}</strong>
                  <a href="${src}" target="_blank" style="color:var(--accent);text-decoration:none;display:inline-flex;align-items:center;gap:4px">${icon('download', 'ic-xs')}<span>下载</span></a>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

  const isCompactMode = state.batchDisplayMode === 'compact';

  const emptyTasksMsg =
    b.mode === 'captain' && tasks.length === 0
      ? b.captain_state?.phase === 'awaiting_confirm'
        ? '队长已完成拆解与命名统筹——请核对上方分工清单，点击「批准计划并全军发兵」立即并发执行。'
        : '队长正在拆解目标与协调命名，完成后各队员执行卡片将自动出现并并行启动…'
      : '当前筛选条件下暂无成员卡片，点击「全部」查看全员。';

  const listHtml =
    visibleTasks.length === 0
      ? `<div class="warm-card empty-soft">${emptyTasksMsg}</div>`
      : `<div class="deliverable-list ${isCompactMode ? 'compact-list' : ''}">
      ${visibleTasks
        .map(({ task: t, triage: tr }) => {
          const liveProg = state.taskProgress.get(t.id);
          const needsApproval = state.taskApprovalFlags.has(t.id);
          const isRunning = t.status === 'running' || t.status === 'queued';
          const isSelected = state.selectedBatchTasks.has(t.id);
          const isExpanded = !isCompactMode || state.expandedBatchTasks.has(t.id);
          const turns = getTaskTurns(t);
          const roundCount = turns.filter((x) => x.role === 'assistant').length;

          const mediaHtml = (t.media || [])
            .map((m) => {
              const src = m.url ? `${m.url}?token=${encodeURIComponent(UI_TOKEN)}` : '';
              if (m.error) return `<div class="deliv-err">附件下载失败: ${esc(m.error)}</div>`;
              if (m.kind === 'image' && src) return `<div class="media-item"><img src="${src}" loading="lazy" /><a href="${src}" target="_blank">${icon('download', 'ic-xs')} ${esc(m.filename)}</a></div>`;
              if (m.kind === 'video' && src) return `<div class="media-item"><video src="${src}" controls preload="metadata"></video><a href="${src}" target="_blank">${icon('download', 'ic-xs')} ${esc(m.filename)}</a></div>`;
              return src ? `<div class="media-item"><a href="${src}" target="_blank">${icon('file', 'ic-xs')} ${esc(m.filename)}</a></div>` : '';
            })
            .join('');

          const commentaryHtml =
            Array.isArray(t.commentary) && t.commentary.length > 0
              ? `<details class="steps-details">
                  <summary style="display:inline-flex;align-items:center;gap:6px">${icon('cpu', 'ic-xs')}<span>云电脑执行步骤 (${t.commentary.length} 步)</span></summary>
                  <ol class="steps-list">${t.commentary.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
                </details>`
              : '';

          const multiTurnHtml =
            turns.length > 2
              ? `<div class="turn-list">
                  ${turns
                    .map((tu, idx) =>
                      tu.role === 'user'
                        ? `<div class="turn-item">
                            <div class="turn-label">${idx === 0 ? '初始指令' : '你的追问 / 拍板'}</div>
                            <div class="turn-user-box">${esc(tu.text)}</div>
                          </div>`
                        : `<div class="turn-item">
                            <div class="turn-label">成员回复 ${tu.push ? '<span class="turn-push-tag">云端新汇报</span>' : ''}</div>
                            ${tu.text ? `<div class="deliv-body">${esc(tu.text)}</div>` : ''}
                          </div>`
                    )
                    .join('')}
                </div>`
              : `${t.prompt ? `<div class="deliv-prompt">${esc(t.prompt)}</div>` : ''}
                 ${t.reply_text ? `<div class="deliv-body">${esc(t.reply_text)}</div>` : ''}`;

          const inlineReplyHtml =
            state.inlineReplyTaskId === t.id
              ? `<div class="inline-reply-row">
                  <input class="clean-input" data-inline-input="${esc(t.id)}" placeholder="直接回复「${esc(t.account_name)}」（回车发送，Esc 取消）…" />
                  <button type="button" class="btn-warm-primary btn-sm" data-inline-send="${esc(t.id)}">发送</button>
                  <button type="button" class="btn-warm-ghost btn-sm" data-inline-cancel="1">取消</button>
                </div>`
              : '';

          return `
            <article class="deliverable-card ${isCompactMode && !isExpanded ? 'compact' : ''} ${isSelected ? 'is-selected' : ''}" data-task-card="${esc(t.id)}">
              <div class="deliv-head">
                <div class="deliv-who">
                  <input type="checkbox" class="task-chk" data-task-select="${esc(t.id)}" ${isSelected ? 'checked' : ''} ${isRunning ? 'disabled' : ''} title="勾选以批量统一回话" />
                  <div class="avatar-sm" style="${avatarStyle(t.account_name)}">${esc(initialChar(t.account_name))}</div>
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                      <strong>${esc(t.account_name || t.account_id)}</strong>
                      ${roundCount > 1 ? `<span class="tag-chip token">${roundCount} 轮</span>` : ''}
                      ${t.item_text && b.mode === 'shard' ? `<span class="tag-chip">${esc(t.item_text.slice(0, 36))}</span>` : ''}
                    </div>
                  </div>
                </div>
                <div class="btn-group">
                  ${t.duration_ms ? `<span class="muted small tnum">${(t.duration_ms / 1000).toFixed(1)}s</span>` : ''}
                  <button type="button" class="star-btn ${t.starred ? 'starred' : ''}" data-task-star="${esc(t.id)}" title="标星采纳，方便后续只导出精华">${icon(t.starred ? 'starFilled' : 'star', 'ic-xs')}<span>${t.starred ? '已采纳' : '采纳'}</span></button>
                  <span class="status-badge ${tr.cls}">${icon(tr.ico || 'clock', 'ic-xs')}<span>${esc(tr.label)}</span></span>
                  ${
                    isCompactMode
                      ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-toggle-expand="${esc(t.id)}"><span>${isExpanded ? '收起' : '展开'}</span>${icon(isExpanded ? 'chevronUp' : 'chevronDown', 'ic-xs')}</button>`
                      : ''
                  }
                </div>
              </div>

              ${
                needsApproval && isRunning
                  ? `<div class="deliv-approval-alert"><span style="display:inline-flex;align-items:center;gap:6px">${icon('bell', 'ic-xs')}<span>该成员正在等待你批准云电脑操作</span></span><button class="btn-warm-primary btn-sm" data-goto-approvals="1">去审批中心放行</button></div>`
                  : ''
              }
              ${isRunning && liveProg ? `<div class="muted small" style="display:inline-flex;align-items:center;gap:6px">${icon('clock', 'ic-xs')}<span>${esc(stripAllEmoji(liveProg))}</span></div>` : ''}

              ${
                isExpanded
                  ? `${multiTurnHtml}${commentaryHtml}${mediaHtml ? `<div class="media-strip">${mediaHtml}</div>` : ''}`
                  : t.reply_text
                    ? `<div class="compact-preview">${esc(t.reply_text)}</div>`
                    : ''
              }

              ${renderChoicesHtml(t.id, t.choices)}
              ${
                Array.isArray(t.pending_inputs) && t.pending_inputs.length > 0
                  ? t.pending_inputs
                      .map(
                        (card, cIdx) => `
                        <div class="secure-banner">
                          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                            ${icon('lock', 'ic-accent')}
                            <strong>${esc(card.subtitle || card.title || '安全输入卡')}</strong>
                            <span class="muted small">${esc(card.verification_code_label || `${card.username_label || '账号'} / ${card.password_label || '密码'}`)}</span>
                          </div>
                          <div class="btn-group">
                            <button type="button" class="btn-warm-primary btn-sm" data-batch-secure-task="${esc(t.id)}" data-batch-secure-idx="${cIdx}">${icon('lock', 'ic-xs')}<span>原位填写</span></button>
                            <button type="button" class="btn-warm-ghost btn-sm" data-task-chrome="${esc(t.account_id)}" data-target-url="${esc(card.capture_url || '')}">${icon('globe', 'ic-xs')}<span>独立 Chrome</span></button>
                          </div>
                        </div>`
                      )
                      .join('')
                  : ''
              }
              ${
                t.browser_state?.site_domain || t.browser_state?.activity_title
                  ? `<div class="muted small" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${icon('globe', 'ic-xs')}<span>云端浏览器：${esc(t.browser_state.activity_title || '')}${t.browser_state.site_domain ? ` (${esc(t.browser_state.site_domain)})` : ''}</span></div>`
                  : ''
              }
              ${t.error_message ? `<div class="deliv-err">${esc(t.error_code || 'ERROR')}: ${esc(stripAllEmoji(t.error_message))}</div>` : ''}
              ${inlineReplyHtml}

              <div class="deliv-foot">
                ${
                  isRunning
                    ? `<button type="button" class="btn-warm-danger btn-sm" data-task-cancel="${esc(t.id)}">${icon('stopCircle', 'ic-xs')}<span>中止此号</span></button>`
                    : `
                      ${t.session_id ? `<button type="button" class="btn-warm btn-sm" data-task-followup="${esc(t.id)}">${icon('message', 'ic-xs')}<span>单条追问</span></button>` : ''}
                      ${t.session_id ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-sync="${esc(t.id)}" title="拉取该号后台异步新汇报与选项">${icon('refresh', 'ic-xs')}<span>查新消息</span></button>` : ''}
                      ${t.has_secure_input && !(t.pending_inputs || []).length ? `<button type="button" class="btn-warm btn-sm" data-task-chrome="${esc(t.account_id)}" data-target-url="">${icon('lock', 'ic-xs')}<span>免登录开独立 Chrome</span></button>` : ''}
                      <button type="button" class="btn-warm-ghost btn-sm" data-task-rerun="${esc(t.id)}">重跑</button>
                      <button type="button" class="btn-warm-ghost btn-sm" data-task-handoff="${esc(t.account_id)}" data-task-session="${esc(t.session_id || '')}">进单聊接管</button>
                    `
                }
              </div>
            </article>
          `;
        })
        .join('')}
    </div>`;

  let captainPanelHtml = '';
  if (b.captain_state) {
    const cs = b.captain_state;
    const phaseOrder = { planning: 0, awaiting_confirm: 0, executing: 1, reviewing: 2, synthesizing: 3, completed: 4, failed: -1 };
    const pIdx = phaseOrder[cs.phase] ?? 0;
    const stepCls = (idx) => (pIdx > idx ? 'done' : pIdx === idx ? 'active' : '');
    const planItems = Array.isArray(cs.plan) ? cs.plan : [];
    const logs = Array.isArray(cs.review_log) ? cs.review_log : [];
    const ranks = Array.isArray(cs.rankings) ? cs.rankings : [];

    captainPanelHtml = `
      <section class="captain-panel">
        <div class="captain-panel-head">
          <div class="captain-title-row">
            <div class="avatar-sm" style="${avatarStyle(cs.captain_name || '缪')}">${esc(initialChar(cs.captain_name || '缪'))}</div>
            <div>
              <h2 style="display:flex;align-items:center;gap:7px">${icon('crown', 'ic-md ic-accent')}<span>队长指挥台 · ${esc(cs.captain_name || '队长')}</span></h2>
              <div class="muted small">${esc(stripAllEmoji(cs.status_message || ''))}</div>
            </div>
          </div>
          <div class="btn-group">
            ${cs.phase === 'awaiting_confirm' ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-captain-approve">${icon('check', 'ic-xs')}<span>批准计划并全军发兵 (${planItems.length})</span></button>` : ''}
            ${cs.phase === 'completed' ? `<button type="button" class="btn-warm btn-sm" id="btn-captain-resynth">${icon('refresh', 'ic-xs')}<span>让队长重新汇总</span></button>` : ''}
            ${cs.captain_session_id && b.captain_account_id ? `<button type="button" class="btn-warm-ghost btn-sm" data-captain-chat="${esc(b.captain_account_id)}" data-captain-session="${esc(cs.captain_session_id)}">进队长单聊</button>` : ''}
          </div>
        </div>

        <div class="captain-stepper">
          <div class="step-node ${stepCls(0)}">${pIdx > 0 ? icon('check', 'ic-xs') : '1.'} 拆活与命名统筹</div>
          <div class="step-node ${stepCls(1)}">${pIdx > 1 ? icon('check', 'ic-xs') : '2.'} 军团并行执行</div>
          <div class="step-node ${stepCls(2)}">${pIdx > 2 ? icon('check', 'ic-xs') : '3.'} 自动巡检纠偏</div>
          <div class="step-node ${stepCls(3)}">${pIdx > 3 ? icon('check', 'ic-xs') : '4.'} 评分标星与总报告</div>
        </div>

        ${
          cs.strategy || cs.naming_rule
            ? `<div class="captain-meta-box">
                ${cs.strategy ? `<div><strong>统筹策略：</strong>${esc(cs.strategy)}</div>` : ''}
                ${cs.naming_rule && cs.naming_rule !== '无' ? `<div><strong>命名防撞车规范：</strong>${esc(cs.naming_rule)}</div>` : ''}
              </div>`
            : ''
        }

        ${
          planItems.length > 0
            ? `<details ${cs.phase === 'awaiting_confirm' || cs.phase === 'executing' ? 'open' : ''}>
                <summary style="cursor:pointer;font-weight:600;font-size:14px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('clipboard', 'ic-xs ic-accent')}<span>队长分工与专属命名清单 (${planItems.length} 位队员)</span></summary>
                <div class="captain-plan-grid" style="margin-top:9px">
                  ${planItems
                    .map(
                      (p) => `
                      <div class="captain-plan-item">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                          <strong>队员 ${esc(p.member)}</strong>
                          <span class="tag-chip token">${esc(p.role)}</span>
                        </div>
                        <div class="muted small" style="display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(p.prompt)}</div>
                      </div>`
                    )
                    .join('')}
                </div>
              </details>`
            : ''
        }

        ${
          logs.length > 0
            ? `<div class="captain-log-list">
                <div style="font-weight:600;font-size:13.5px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('search', 'ic-xs ic-accent')}<span>队长自动巡检日志</span></div>
                ${logs
                  .map(
                    (lg) => `
                    <div class="captain-log-item">
                      <strong>第 ${lg.round} 轮：</strong>${esc(lg.note)}
                      ${
                        Array.isArray(lg.actions) && lg.actions.length > 0
                          ? `<div class="muted small" style="margin-top:4px">${lg.actions.map((a) => `追问 <strong>${esc(a.member)}</strong>（${esc(a.reason)}）`).join('； ')}</div>`
                          : ''
                      }
                    </div>`
                  )
                  .join('')}
              </div>`
            : ''
        }

        ${
          cs.report_markdown
            ? `<div style="display:flex;flex-direction:column;gap:8px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <strong style="font-size:15.5px;display:inline-flex;align-items:center;gap:6px">${icon('fileText', 'ic-accent')}<span>队长验收总报告</span></strong>
                  ${cs.verdict ? `<span class="status-badge st-completed">${esc(cs.verdict)}</span>` : ''}
                </div>
                <div class="captain-report-box">${esc(cs.report_markdown)}</div>
              </div>`
            : ''
        }

        ${
          ranks.length > 0
            ? `<div style="display:flex;flex-direction:column;gap:7px">
                <strong style="font-size:14px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('award', 'ic-xs ic-accent')}<span>队长评分榜（优胜者已自动标星采纳）</span></strong>
                <div class="captain-rankings">
                  ${ranks
                    .map(
                      (r) => `
                      <div class="rank-pill ${r.adopt ? 'adopted' : ''}">
                        <span style="display:inline-flex;align-items:center;gap:4px">${r.adopt ? icon('starFilled', 'ic-xs ic-accent') : ''}<strong>${esc(r.member)}</strong></span>
                        ${r.score !== null && r.score !== undefined ? `<span class="rank-score">${r.score}分</span>` : ''}
                        ${r.note ? `<span class="muted small">${esc(r.note)}</span>` : ''}
                      </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }

        ${cs.error ? `<div class="deliv-err">${esc(cs.error)}</div>` : ''}
      </section>
    `;
  }

  const captainBusyNow =
    b.captain_state && ['planning', 'executing', 'reviewing', 'synthesizing'].includes(b.captain_state.phase);
  const round2BarHtml =
    tasks.length > 0
      ? `<div class="round2-bar">
          <div class="round2-summary">
            <strong style="display:inline-flex;align-items:center;gap:6px">${icon('zap', 'ic-xs ic-accent')}<span>第二轮控场台</span></strong>
            <span class="muted small">
              ${
                focusCandidates.length > 0
                  ? `当前有 <strong class="tnum" style="color:var(--accent)">${focusCandidates.length}</strong> 位待你处理${batchApprovals.length ? `（含 ${batchApprovals.length} 条云审批）` : ''}`
                  : `全员无卡点 · 可逐个刷牌验收并标星采纳`
              }
            </span>
          </div>
          <div class="btn-group">
            ${
              focusCandidates.length > 0
                ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-open-focus-todo">${icon('target', 'ic-xs')}<span>逐个处理待办 (${focusCandidates.length})</span></button>`
                : `<button type="button" class="btn-warm btn-sm" id="btn-open-focus-all">${icon('target', 'ic-xs')}<span>逐个验收成品 (${tasks.length})</span></button>`
            }
            ${
              textWaitingTasks.length > 0
                ? `<button type="button" class="btn-warm btn-sm" id="btn-quick-default-all" title="一键向全部反问确认的成员统一回复按最优默认直接干，零勾选零打字">${icon('zap', 'ic-xs')}<span>一键全回「按默认直接干」 (${textWaitingTasks.length})</span></button>`
                : ''
            }
            ${
              batchApprovals.length > 0
                ? `<button type="button" class="btn-warm btn-sm" id="btn-batch-approve-all">${icon('checkCircle', 'ic-xs')}<span>一键批准本批审批 (${batchApprovals.length})</span></button>`
                : ''
            }
            ${
              !captainBusyNow
                ? `<button type="button" class="btn-warm btn-sm" id="btn-captain-takeover" title="让队长通读本批次全部回执，自动给反问/跑偏的队员代拍板纠偏，并出具总报告与 Top 3 采纳推荐">${icon('crown', 'ic-xs ic-accent')}<span>请队长接管本轮</span></button>`
                : ''
            }
          </div>
        </div>`
      : '';

  root.innerHTML = `
    <div class="batch-hero">
      <div style="flex:1;min-width:260px">
        <h1>${esc(stripLeadingEmoji(b.title))}</h1>
        <div class="muted small tnum">
          <span class="status-badge st-${esc(b.status)}">${esc(STATUS_LABELS[b.status] || b.status)}</span>
          &nbsp;·&nbsp;${esc(modeLabel)} &nbsp;·&nbsp;成功 ${b.completed_tasks} / 总计 ${b.total_tasks}${b.failed_tasks ? `（失败 ${b.failed_tasks}）` : ''}
          ${allMedia.length ? ` · 成片 ${allMedia.length} 个` : ''}
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>
      <div class="btn-group">
        <div class="mode-pills">
          <button type="button" class="mode-pill ${state.batchDisplayMode === 'compact' ? 'active' : ''}" data-batch-view="compact">${icon('layers', 'ic-xs')}<span>紧凑总览</span></button>
          <button type="button" class="mode-pill ${state.batchDisplayMode === 'full' ? 'active' : ''}" data-batch-view="full">${icon('fileText', 'ic-xs')}<span>全文</span></button>
          ${allMedia.length > 0 ? `<button type="button" class="mode-pill ${state.batchDisplayMode === 'gallery' ? 'active' : ''}" data-batch-view="gallery">${icon('layoutGrid', 'ic-xs')}<span>画廊 (${allMedia.length})</span></button>` : ''}
        </div>
        <button type="button" class="btn-warm btn-sm" id="btn-batch-sync" title="一键把所有成员后台新完成的消息、选项和成片拉回卡片">${icon('refresh', 'ic-xs')}<span>同步云端回执</span></button>
        ${isActive ? `<button type="button" class="btn-warm-danger btn-sm" id="btn-batch-cancel">取消排队</button>` : ''}
        ${b.failed_tasks > 0 ? `<button type="button" class="btn-warm btn-sm" id="btn-batch-retry">重试失败 (${b.failed_tasks})</button>` : ''}
        ${counts.starred > 0 ? `<a class="btn-warm-primary btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=md&starred=1&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">${icon('starFilled', 'ic-xs')}<span>导出已采纳 (${counts.starred})</span></a>` : ''}
        <a class="btn-warm-ghost btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=md&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">导出 MD</a>
        <a class="btn-warm-ghost btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=json&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">JSON</a>
      </div>
    </div>

    ${captainPanelHtml}
    ${round2BarHtml}

    ${
      state.batchDisplayMode !== 'gallery' && tasks.length > 0
        ? `<div class="triage-bar">
            <div class="triage-tabs">
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'all' ? 'active' : ''}" data-triage="all">全部 (${counts.all})</button>
              <button type="button" class="triage-tab warn-pill ${state.batchTriageFilter === 'waiting' ? 'active' : ''}" data-triage="waiting">${icon('clock', 'ic-xs')}<span>等你拍板 (${counts.waiting})</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'unhandled' ? 'active' : ''}" data-triage="unhandled">${icon('filter', 'ic-xs')}<span>只看未处理 (${counts.unhandled})</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'running' ? 'active' : ''}" data-triage="running">${icon('activity', 'ic-xs')}<span>执行中 (${counts.running})</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'done' ? 'active' : ''}" data-triage="done">${icon('checkCircle', 'ic-xs')}<span>已交差 (${counts.done})</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'starred' ? 'active' : ''}" data-triage="starred">${icon('starFilled', 'ic-xs')}<span>已采纳 (${counts.starred})</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'failed' ? 'active' : ''}" data-triage="failed">${icon('xCircle', 'ic-xs')}<span>失败/中止 (${counts.failed})</span></button>
            </div>
            <div class="triage-actions">
              <button type="button" class="group-pill" data-batch-sel="visible">勾选当前 (${visibleTasks.filter((x) => x.triage.key !== 'running').length})</button>
              <button type="button" class="group-pill" data-batch-sel="invert">反选</button>
              <button type="button" class="group-pill" data-batch-sel="none">清空</button>
            </div>
          </div>`
        : ''
    }

    ${state.batchDisplayMode === 'gallery' && allMedia.length > 0 ? galleryHtml : listHtml}
  `;

  renderBatchReplyDock();
  if (state.inlineReplyTaskId) {
    root.querySelector(`[data-inline-input="${CSS.escape(state.inlineReplyTaskId)}"]`)?.focus();
  }
}

function renderQuotaGauge(acc) {
  const q = acc.quota;
  if (!q || (q.remaining_percent === undefined && q.remaining_percent !== 0 && !q.plan)) {
    return `<div class="quota-box"><div class="quota-top"><span class="muted">周额度未同步</span><span class="muted small">点右上角「刷新全员额度」</span></div></div>`;
  }
  const rem = typeof q.remaining_percent === 'number' ? q.remaining_percent : null;
  const fillCls = rem !== null ? (rem <= 15 ? 'low' : rem <= 35 ? 'mid' : '') : '';
  const planText = q.plan || 'Muse';
  const resetText = q.reset_label || q.subtitle || '';
  const bonus = parseBonusTokensYi(acc);
  const topup = bonus ? `附赠 ${bonus.label} Token` : q.topup_label || '';
  return `
    <div class="quota-box">
      <div class="quota-top tnum">
        <span><strong>${rem !== null ? `周余量 ${rem}%` : q.state === 'UNLIMITED' ? '无限额度' : esc(planText)}</strong> <span class="muted">· ${esc(planText)}${topup ? ` · ${esc(topup)}` : ''}</span></span>
        <span class="muted small">${esc(resetText)}</span>
      </div>
      ${rem !== null ? `<div class="quota-track"><div class="quota-fill ${fillCls}" style="width:${rem}%"></div></div>` : ''}
    </div>
  `;
}

function renderMembers() {
  const activeList = state.accounts.filter((a) => !isReserveAccount(a));
  const flaggedList = state.accounts.filter((a) => isFlaggedAccount(a));
  const reserveList = state.accounts.filter((a) => isReserveAccount(a));
  const ready = activeList.filter((a) => a.has_cookie && !isFlaggedAccount(a)).length;
  const quotas = activeList.filter((a) => !isFlaggedAccount(a)).map((a) => a.quota?.remaining_percent).filter((n) => typeof n === 'number');
  const totalYi = formatTotalYi(activeList.filter((a) => !isFlaggedAccount(a)));

  $('#st-total').textContent = `${activeList.length} / ${reserveList.length}`;
  $('#st-ready').textContent = ready;
  $('#st-avg-quota').textContent = totalYi
    ? totalYi
    : quotas.length
      ? `${Math.round(quotas.reduce((s, x) => s + x, 0) / quotas.length)}%`
      : '—';
  $('#st-proxies').textContent = state.proxies.length;

  $('#cnt-role-active').textContent = activeList.length;
  if ($('#cnt-role-flagged')) $('#cnt-role-flagged').textContent = flaggedList.length;
  $('#cnt-role-reserve').textContent = reserveList.length;
  $('#cnt-role-all').textContent = state.accounts.length;
  $$('#member-role-tabs .role-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.roleTab === state.memberRoleTab);
    if (btn.dataset.roleTab === 'flagged') btn.classList.toggle('has-flagged', flaggedList.length > 0);
  });

  // Render 1-click Revival & Circuit-Breaker Banner whenever flagged accounts exist
  const revBanner = $('#revival-banner');
  if (revBanner) {
    const activeFlagged = activeList.filter((a) => isFlaggedAccount(a));
    if (flaggedList.length === 0) {
      revBanner.classList.add('hidden');
      revBanner.innerHTML = '';
    } else {
      revBanner.classList.remove('hidden');
      revBanner.innerHTML = `
        <div>
          <strong>${icon('shield', 'ic-sm')} 自动风控熔断生效中：</strong>当前有 <strong class="tnum">${flaggedList.length}</strong> 位成员需安全复核/重登（已自动排除出默认派单与后台扫描，防止继续撞墙）。建议先在「设置」换用独享干净静态代理再点 <strong>${icon('lifebuoy', 'ic-sm')} 一键复活</strong>，或直接退入预备役。
        </div>
        <div class="btn-group">
          ${state.memberRoleTab !== 'flagged' ? `<button type="button" class="btn-warm btn-sm" id="btn-show-flagged-tab">只看待复活 (${flaggedList.length})</button>` : ''}
          ${activeFlagged.length > 0 ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-bulk-demote-flagged">${icon('shield', 'ic-sm')} 批量退预备役 (${activeFlagged.length})</button>` : ''}
        </div>
      `;
      $('#btn-show-flagged-tab')?.addEventListener('click', () => {
        state.memberRoleTab = 'flagged';
        renderMembers();
      });
      $('#btn-bulk-demote-flagged')?.addEventListener('click', async () => {
        if (!confirm(`将这 ${activeFlagged.length} 位待复核成员批量退入「预备役」？\n• 全部历史任务、成片与聊天记录 100% 保留\n• 自动释放它们绑定的旧代理端口，避免继续触发风控`)) return;
        const r = await api('POST', '/api/accounts/bulk-demote-flagged', {});
        toast(`已将 ${r.count} 位成员安全退入预备役（历史成果全部保留）`);
        await refreshOverview();
      });
    }
  }

  const roleFiltered =
    state.memberRoleTab === 'active'
      ? activeList
      : state.memberRoleTab === 'flagged'
        ? flaggedList
        : state.memberRoleTab === 'reserve'
          ? reserveList
          : state.accounts;

  const groups = [...new Set(roleFiltered.map((a) => a.group_name).filter(Boolean))];
  const filterEl = $('#acc-group-filter');
  const prev = filterEl.value;
  filterEl.innerHTML =
    `<option value="">全部分组 (${roleFiltered.length})</option>` +
    groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
  if (groups.includes(prev)) filterEl.value = prev;

  const q = ($('#acc-search').value || '').trim().toLowerCase();
  const groupVal = filterEl.value;
  const conflictSet = new Set(state.conflicts.conflictedAccountIds || []);

  const filtered = roleFiltered.filter((a) => {
    if (groupVal && a.group_name !== groupVal) return false;
    if (!q) return true;
    return [a.name, a.group_name, a.exit_region, a.notes, getTokenTag(a), parseBonusTokensYi(a)?.label, a.proxy_masked]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const grid = $('#accounts-grid');
  if (filtered.length === 0) {
    const emptyMsg =
      state.memberRoleTab === 'reserve'
        ? '预备役目前为空。点击右上角「批量导入 (.txt)」并选择「导入到预备役」，即可随时囤一批备份号（不占正式派单名额，也不占独立端口），坏号时一键顶替。'
        : '还没有家族成员，点右上角「+ 新增成员」或「批量导入 (.txt)」即可加入。';
    grid.innerHTML = `<div class="warm-card empty-soft" style="grid-column:1/-1">${emptyMsg}</div>`;
    return;
  }

  const hasReadyReserve = reserveList.some((r) => r.has_cookie && r.status !== 'auth_expired');

  grid.innerHTML = filtered
    .map((a) => {
      const reserve = isReserveAccount(a);
      const isWarn = !reserve && (conflictSet.has(a.id) || isFlaggedAccount(a));
      const isFlagged = isFlaggedAccount(a);
      const isBroken = isFlagged || ['error', 'proxy_error'].includes(a.status);
      const stLabel = isFlagged ? STATUS_LABELS[a.status] : reserve ? '预备待命' : STATUS_LABELS[a.status] || a.status;
      const stCls = isFlagged ? `st-${esc(a.status)}` : reserve ? 'st-reserve' : `st-${esc(a.status)}`;
      const customTag = getTokenTag(a);
      const bonus = parseBonusTokensYi(a);
      const autoTokenBadge = bonus ? `${bonus.label} Token` : '';
      const videoLimited = Boolean(a.quota?.video_limited);
      const routeShort = a.proxy_missing
        ? '代理已失效（已阻断直连）'
        : a.proxy_masked
          ? a.proxy_masked.replace(/\s*\([^)]*\)$/, '')
          : reserve
            ? '未占端口（转正时自动分配）'
            : '直连（主出口）';

      const actionsHtml = isFlagged
        ? `
            <button class="btn-warm-primary btn-sm" data-act="revive" title="自动注入当前登录态打开该号独立 Chrome 直达复核页，验证通过后自动捕获恢复上线">${icon('lifebuoy', 'ic-sm')} 一键复活</button>
            <button class="btn-warm btn-sm" data-act="revive-check" title="在独立 Chrome 通过验证后，点这里立即复测并恢复上线">${icon('checkCircle', 'ic-sm')} 已验证复测</button>
            ${
              !reserve && hasReadyReserve
                ? `<button class="btn-warm-ghost btn-sm" data-act="replace-reserve" title="保留本号全部历史成果，把独立端口无缝移交给一名预备役成员">${icon('repeat', 'ic-sm')} 预备役顶替</button>`
                : ''
            }
            ${!reserve ? `<button class="btn-warm-ghost btn-sm" data-act="demote">退预备役</button>` : ''}
            <button class="btn-warm-ghost btn-sm" data-act="edit">换线路/设置</button>
          `
        : reserve
        ? `
            <button class="btn-warm-primary btn-sm" data-act="promote">${icon('zap', 'ic-sm')} 一键转正</button>
            <button class="btn-warm btn-sm" data-act="check">测活 / 查额</button>
            <button class="btn-warm-ghost btn-sm" data-act="edit">更新 / 设置</button>
            <button class="btn-warm-danger btn-sm" data-act="delete">移除</button>
          `
        : `
            <button class="btn-warm-primary btn-sm" data-act="chat">单聊</button>
            <button class="btn-warm btn-sm" data-act="chrome-login">${a.has_cookie ? '独立 Chrome' : 'Chrome 登录'}</button>
            <button class="btn-warm-ghost btn-sm" data-act="check">测活</button>
            ${
              hasReadyReserve
                ? `<button class="${isBroken ? 'btn-warm-primary' : 'btn-warm-ghost'} btn-sm" data-act="replace-reserve" title="保留本号全部历史成果，把独立端口无缝移交给一名预备役成员">${icon('repeat', 'ic-sm')} 预备役顶替</button>`
                : ''
            }
            <button class="btn-warm-ghost btn-sm" data-act="demote" title="暂不参战，释放独立端口，历史工作全部保留">退预备役</button>
            <button class="btn-warm-ghost btn-sm" data-act="edit">设置</button>
            <button class="btn-warm-danger btn-sm" data-act="delete">移除</button>
          `;

      return `
        <div class="member-card ${isWarn ? 'warn-border' : ''} ${reserve ? 'is-reserve' : ''}" data-acc-id="${esc(a.id)}">
          <div class="member-head">
            <div class="member-id-box">
              <div class="avatar-sm" style="${avatarStyle(a.name)}">${esc(initialChar(a.name))}</div>
              <div style="min-width:0">
                <div class="member-title">
                  <span>${esc(a.name)}</span>
                  ${reserve ? `<span class="tag-chip reserve">${icon('shield', 'ic-xs')} 预备役</span>` : `<span class="tag-chip">${esc(a.group_name)}</span>`}
                  ${autoTokenBadge ? `<span class="tag-chip token">${esc(autoTokenBadge)}</span>` : ''}
                  ${customTag && customTag !== autoTokenBadge ? `<span class="tag-chip token">${esc(customTag)}</span>` : ''}
                  ${videoLimited ? `<span class="tag-chip cool">视频冷却</span>` : ''}
                </div>
                <div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.status_detail || (a.has_cookie ? '已就绪' : '待登录'))}</div>
              </div>
            </div>
            <span class="status-badge ${stCls}">${esc(stLabel)}</span>
          </div>

          ${renderQuotaGauge(a)}

          <div class="member-info">
            <div class="member-info-row"><span>出口路线</span><span>${esc(routeShort)}</span></div>
            <div class="member-info-row"><span>地区 / 纯度</span><span class="tnum" style="display:inline-flex;align-items:center;gap:5px">${ipPurityBadge(a.ip_type)}${a.exit_region ? `${esc(a.exit_region)} · ${a.proxy_latency_ms ?? '-'}ms` : shortRegion(a) || (reserve ? '待命' : '未测活')}</span></div>
          </div>

          <div class="member-actions">${actionsHtml}</div>
        </div>
      `;
    })
    .join('');
}

function renderApprovals() {
  updateApprovalsSyncMeta();
  const root = $('#approvals-root');
  const allowAllBtn = $('#btn-approvals-allow-all');
  allowAllBtn.classList.toggle('hidden', state.approvals.length < 2);

  if (state.approvals.length === 0 && state.pendingInputs.length === 0) {
    root.innerHTML = `<div class="warm-card empty-soft">${
      state.approvalsScanning
        ? `${icon('clock', 'ic-sm')} 正在后台并行同步全员云电脑状态（约 2–4 秒），请稍候…`
        : `${icon('checkCircle', 'ic-sm')} 当前没有任何成员卡在云电脑审批或安全输入卡上。新产生的审批会实时推送，也可随时点右上角「立即重扫」。`
    }</div>`;
    return;
  }

  const parts = [];
  if (state.approvals.length > 0) {
    parts.push(`<div class="intervention-section-title">${icon('flag', 'ic-sm')} 云电脑操作审批 (${state.approvals.length})</div>`);
    parts.push(
      ...state.approvals.map((ap, idx) => {
        const opts = Array.isArray(ap.decision_options) ? ap.decision_options : ['allow_once', 'deny'];
        const canAlways = opts.includes('allow_always') && ap.allow_always_scope;
        return `
          <div class="approval-card" data-ap-idx="${idx}">
            <div class="approval-head">
              <div class="deliv-who">
                <div class="avatar-sm" style="${avatarStyle(ap.account_name)}">${esc(initialChar(ap.account_name))}</div>
                <div>
                  <strong>${esc(ap.account_name)}</strong>
                  <span class="tag-chip">${esc(ap.group_name || '')}</span>
                  <span class="tag-chip token">${esc(ap.action_type || 'egress')}</span>
                </div>
              </div>
              <div class="btn-group">
                <button class="btn-warm-primary btn-sm" data-ap-decide="allow_once">${icon('check', 'ic-sm')} 批准本次</button>
                ${canAlways ? `<button class="btn-warm btn-sm" data-ap-decide="allow_always">${icon('unlock', 'ic-sm')} 始终允许此域</button>` : ''}
                <button class="btn-warm-danger btn-sm" data-ap-decide="deny">${icon('x', 'ic-sm')} 拒绝</button>
                <button class="btn-warm-ghost btn-sm" data-ap-chrome="${esc(ap.account_id)}" data-target-url="">开独立 Chrome</button>
              </div>
            </div>
            <div style="font-weight:600">${esc(ap.title)}</div>
            ${ap.detail || ap.domain ? `<div class="approval-detail">${esc(ap.domain ? `[${ap.domain}] ` : '')}${esc(ap.detail)}</div>` : ''}
          </div>
        `;
      })
    );
  }

  if (state.pendingInputs.length > 0) {
    parts.push(`<div class="intervention-section-title" style="margin-top:8px">${icon('lock', 'ic-sm')} 安全输入卡 / 人工登录队列 (${state.pendingInputs.length})</div>`);
    parts.push(
      ...state.pendingInputs.map(
        (card, idx) => `
        <div class="approval-card secure-card">
          <div class="approval-head">
            <div class="deliv-who">
              <div class="avatar-sm" style="${avatarStyle(card.account_name)}">${esc(initialChar(card.account_name))}</div>
              <div>
                <strong>${esc(card.account_name)}</strong>
                <span class="tag-chip token">${esc(card.title || 'Secure Store')}</span>
                <span class="tag-chip">${esc(card.batch_title?.slice(0, 18) || '近期任务')}</span>
              </div>
            </div>
            <div class="btn-group">
              <button class="btn-warm-primary btn-sm" data-ap-secure-idx="${idx}">${icon('lock', 'ic-sm')} 原位填写</button>
              <button class="btn-warm-ghost btn-sm" data-ap-chrome="${esc(card.account_id)}" data-target-url="${esc(card.capture_url || '')}">独立 Chrome</button>
              <button class="btn-warm-ghost btn-sm" data-ap-goto-batch="${esc(card.batch_id)}">回任务批次</button>
            </div>
          </div>
          <div style="font-weight:600">${esc(card.subtitle || card.page_url || '需要人工安全输入')}</div>
          <div class="muted small">需填字段：<code>${esc(card.username_label || '账号')}</code> · <code>${esc(card.password_label || '密码')}</code>${card.page_url ? ` · 目标页：${esc(card.page_url.slice(0, 80))}` : ''}</div>
          ${card.browser_state?.site_domain ? `<div class="muted small">${icon('globe', 'ic-xs')} 云端浏览器当前停留：${esc(card.browser_state.activity_title || '')} (${esc(card.browser_state.site_domain)})</div>` : ''}
        </div>
      `
      )
    );
  }

  root.innerHTML = parts.join('');
}

function renderProxies() {
  $('#pool-count-label').textContent = state.proxies.length;
  $('#proxy-presets').innerHTML = state.presets
    .map((p) => `<button type="button" class="pill-btn" data-preset-url="${esc(p.url)}" data-preset-label="${esc(p.label)}">${esc(p.label)}</button>`)
    .join('');

  const list = $('#proxies-list');
  if (state.proxies.length === 0) {
    list.innerHTML = `<div class="empty-soft">代理池为空。可在上方一键启动 Clash Verge 多端口，或在左侧手动粘贴。</div>`;
    return;
  }

  list.innerHTML = state.proxies
    .map(
      (p) => `
      <div class="proxy-row" data-proxy-id="${esc(p.id)}">
        <div style="min-width:0">
          <div style="font-weight:500;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.label)}</span>
            ${ipPurityBadge(p.ip_type, p.risk_score)}
          </div>
          <div class="muted small mono">${p.exit_region ? `${esc(p.exit_region)} (${esc(maskIp(p.exit_ip))}) · ${p.latency_ms ?? '-'}ms${p.exit_timezone ? ` · ${esc(p.exit_timezone)}` : ''}` : esc(p.url_masked)}</div>
          ${p.isp_org ? `<div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">ISP: ${esc(p.isp_org)}</div>` : ''}
        </div>
        <div class="btn-group" style="flex-shrink:0">
          <span class="status-badge ${p.status === 'ok' ? 'st-online' : p.status === 'error' ? 'st-error' : 'st-idle'}">${p.status === 'ok' ? '连通' : p.status === 'error' ? '不可达' : '未测'}</span>
          <button class="btn-warm-ghost btn-sm" data-px-act="test">测试</button>
          <button class="btn-warm-danger btn-sm" data-px-act="delete">删</button>
        </div>
      </div>
    `
    )
    .join('');
}

function renderClashPanel() {
  const st = state.clashStatus;
  const line = $('#clash-status-line');
  const stopBtn = $('#btn-clash-stop');
  const startBtn = $('#btn-clash-start');
  if (!st) return;

  if (!st.available) {
    line.textContent = '未检测到 Clash Verge 内核；可在下方手动添加独立代理。';
    startBtn.disabled = true;
    stopBtn.classList.add('hidden');
    return;
  }
  startBtn.disabled = false;
  if (st.running) {
    line.innerHTML = `<span style="display:inline-flex;align-items:center;gap:6px;color:var(--ok);font-weight:600"><span style="width:7px;height:7px;border-radius:50%;background:var(--ok);display:inline-block"></span>运行中</span> · 已独立拆出 <strong class="tnum">${st.count}</strong> 个本机端口 (<code>127.0.0.1:${st.base_port}..${st.base_port + st.count - 1}</code>) · 顺着主路由转发`;
    startBtn.textContent = '重新应用';
    stopBtn.classList.remove('hidden');
  } else {
    line.innerHTML = `已检测到 Clash Verge 内核 · 未启动独立分流${st.last_error ? ` · <span style="color:var(--danger)">${esc(st.last_error)}</span>` : ''}`;
    startBtn.textContent = '启动多端口';
    stopBtn.classList.add('hidden');
  }

  const sel = $('#clash-profile-select');
  if (state.clashProfiles.length > 0) {
    const prev = sel.value;
    sel.innerHTML = state.clashProfiles
      .map((p) => `<option value="${esc(p.uid)}">${esc(p.name)} (${p.usable_count} 个节点${p.active ? ' · 当前主用' : ''})</option>`)
      .join('');
    if (prev && state.clashProfiles.some((p) => p.uid === prev)) sel.value = prev;
    renderClashNodesPreview();
  }
}

function renderClashNodesPreview() {
  const preview = $('#clash-nodes-preview');
  const uid = $('#clash-profile-select').value;
  const prof = state.clashProfiles.find((p) => p.uid === uid);
  const st = state.clashStatus;

  if (st?.running && st.mappings?.length) {
    preview.classList.remove('hidden');
    preview.innerHTML = st.mappings.map((m) => `<span class="node-chip">:${m.port} · ${esc(m.node_name)}</span>`).join('');
    return;
  }
  if (!prof || !prof.nodes?.length) {
    preview.classList.add('hidden');
    return;
  }
  const rawMax = Number($('#clash-max-nodes').value || 0);
  const maxN = rawMax <= 0 ? prof.nodes.length : rawMax;
  const basePort = Number($('#clash-base-port').value || 17901);
  preview.classList.remove('hidden');
  preview.innerHTML = prof.nodes.slice(0, maxN).map((n, idx) => `<span class="node-chip">:${basePort + idx} · ${esc(n.name)}</span>`).join('');
}

async function scanClashProfiles() {
  const data = await api('GET', '/api/clash/profiles');
  state.clashProfiles = data.profiles || [];
  state.clashStatus = data.clash || state.clashStatus;
  renderClashPanel();
}

// ---- Direct Chat ----

function renderChatMessages() {
  const root = $('#chat-messages');
  if (!state.chatAccountId) {
    root.innerHTML = `<div class="empty-soft">从左侧「快捷单聊」选择一位家族成员即可开始对话。</div>`;
    return;
  }
  if (state.chatMessages.length === 0) {
    root.innerHTML = `<div class="empty-soft">直接输入消息开始对话，或点右上角「同步历史」拉取远端记录。</div>`;
    return;
  }
  root.innerHTML = state.chatMessages
    .map((m) => {
      const mediaHtml = (m.media || [])
        .map((f) => {
          const src = f.url ? `${f.url}?token=${encodeURIComponent(UI_TOKEN)}` : '';
          if (f.kind === 'image' && src) return `<div class="media-item"><img src="${src}" /><a href="${src}" target="_blank">${esc(f.filename)}</a></div>`;
          if (f.kind === 'video' && src) return `<div class="media-item"><video src="${src}" controls></video><a href="${src}" target="_blank">${esc(f.filename)}</a></div>`;
          return src ? `<div class="media-item"><a href="${src}" target="_blank">${icon('file', 'ic-xs')} ${esc(f.filename)}</a></div>` : '';
        })
        .join('');
      if (m.role === 'user') return `<div class="msg-row user"><div class="msg-user-bubble">${esc(m.text)}</div></div>`;
      return `<div class="msg-row assistant"><div class="msg-ai-body">${esc(m.text)}</div>${mediaHtml ? `<div class="media-strip" style="margin-top:8px">${mediaHtml}</div>` : ''}</div>`;
    })
    .join('');
  root.scrollTop = root.scrollHeight;
}

async function openChatAccount(accountId, presetSessionId = '') {
  if (state.chatAccountId !== accountId) {
    state.chatAttachments = [];
    renderAttachBar($('#chat-attach-bar'), state.chatAttachments, 'data-rm-chat-att');
  }
  state.chatAccountId = accountId;
  state.chatSessionId = presetSessionId || '';
  switchView('chat');

  const acc = state.accounts.find((a) => a.id === accountId);
  const name = acc?.name || accountId;
  $('#chat-avatar').textContent = initialChar(name);
  $('#chat-avatar').setAttribute('style', avatarStyle(name));
  $('#chat-active-title').textContent = name;
  const qStr = typeof acc?.quota?.remaining_percent === 'number' ? ` · 剩余额度 ${acc.quota.remaining_percent}%` : '';
  $('#chat-active-meta').textContent = acc ? `${shortRegion(acc) || '直连'}${qStr}` : '';

  const sel = $('#chat-session-select');
  sel.innerHTML = `<option value="">主对话</option>`;

  if (presetSessionId) {
    const opt = document.createElement('option');
    opt.value = presetSessionId;
    opt.textContent = `任务旁聊 (${presetSessionId.slice(0, 8)})`;
    sel.appendChild(opt);
    sel.value = presetSessionId;
    try {
      const live = await api('GET', `/api/accounts/${encodeURIComponent(accountId)}/messages?sync=1&session_id=${encodeURIComponent(presetSessionId)}`);
      state.chatMessages = (live.messages || []).map((m) => ({ ...m, media: [] }));
      renderChatMessages();
    } catch {
      state.chatMessages = [];
      renderChatMessages();
    }
  } else {
    const data = await api('GET', `/api/accounts/${encodeURIComponent(accountId)}/messages`);
    state.chatMessages = data.messages || [];
    renderChatMessages();
  }

  if (acc?.has_cookie) {
    api('GET', `/api/accounts/${encodeURIComponent(accountId)}/sessions`)
      .then((sData) => {
        const cur = state.chatSessionId;
        sel.innerHTML =
          `<option value="">主对话</option>` +
          (sData.sessions || [])
            .filter((s) => s.is_thread)
            .map((s) => `<option value="${esc(s.session_id)}">${esc(s.title)}</option>`)
            .join('');
        if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
      })
      .catch(() => {});
  }
}

// ---- Home Workbench Interactions ----

function setHomeMode(mode) {
  state.dispatchMode = mode;
  $$('#home-mode-pills .mode-pill').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('#home-shard-wrap').classList.toggle('hidden', mode !== 'shard');
  $('#home-captain-bar')?.classList.toggle('hidden', mode !== 'captain');
}

$('#home-captain-select')?.addEventListener('change', (e) => {
  state.captainAccountId = e.target.value;
  renderHomeWorkbench();
});
$('#home-captain-rounds')?.addEventListener('change', (e) => {
  state.captainMaxRounds = Number(e.target.value || 1);
  renderHomeWorkbench();
});
$('#home-captain-confirm')?.addEventListener('change', (e) => {
  state.captainConfirmPlan = e.target.checked;
  renderHomeWorkbench();
});

function setMediaMode(enabled) {
  state.homeMediaMode = Boolean(enabled);
  $('#btn-home-media-mode').classList.toggle('active', state.homeMediaMode);
  if (state.homeMediaMode && Number($('#home-opt-wait').value) < 480) {
    $('#home-opt-wait').value = '480';
  }
  renderHomeWorkbench();
}

function setAntiQuestion(enabled) {
  state.homeAntiQuestion = Boolean(enabled);
  $('#btn-home-anti-q')?.classList.toggle('active', state.homeAntiQuestion);
  renderHomeWorkbench();
}

$('#home-mode-pills').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (btn) {
    setHomeMode(btn.dataset.mode);
    renderHomeWorkbench();
  }
});

$('#btn-home-media-mode').addEventListener('click', () => setMediaMode(!state.homeMediaMode));
$('#btn-home-anti-q')?.addEventListener('click', () => setAntiQuestion(!state.homeAntiQuestion));
$('#home-opt-isolated')?.addEventListener('change', () => renderHomeWorkbench());
$('#home-opt-stagger')?.addEventListener('change', () => renderHomeWorkbench());
$('#home-opt-stagger-sec')?.addEventListener('input', () => renderHomeWorkbench());
$('#home-opt-max-conc')?.addEventListener('input', () => renderHomeWorkbench());

$('#btn-member-popover').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#member-popover').classList.toggle('hidden');
});

$('#member-popover').addEventListener('click', (e) => {
  e.stopPropagation();
  const ready = state.accounts.filter((a) => a.enabled && a.has_cookie);
  const gBtn = e.target.closest('[data-pop-group]');
  if (gBtn) {
    state.selectedMembers.clear();
    ready.filter((a) => a.group_name === gBtn.dataset.popGroup).forEach((a) => state.selectedMembers.add(a.id));
    renderHomeWorkbench();
    return;
  }
  if (e.target.closest('[data-pop-high]')) {
    state.selectedMembers.clear();
    ready.filter((a) => (a.quota?.remaining_percent ?? 100) > 30).forEach((a) => state.selectedMembers.add(a.id));
    renderHomeWorkbench();
    return;
  }
  const allBtn = e.target.closest('[data-pop-all]');
  if (allBtn) {
    if (allBtn.dataset.popAll === 'all') ready.forEach((a) => state.selectedMembers.add(a.id));
    else state.selectedMembers.clear();
    renderHomeWorkbench();
    return;
  }
  const mBtn = e.target.closest('[data-pop-member]');
  if (mBtn) {
    const id = mBtn.dataset.popMember;
    if (state.selectedMembers.has(id)) state.selectedMembers.delete(id);
    else state.selectedMembers.add(id);
    renderHomeWorkbench();
  }
});

$('#btn-home-attach').addEventListener('click', () => $('#home-file-input').click());
$('#home-file-input').addEventListener('change', async (e) => {
  state.homeAttachments = await readFilesToAttachments(e.target.files, state.homeAttachments);
  e.target.value = '';
  renderHomeWorkbench();
});

// Drag-and-drop any document/image/video directly onto Home composer
const homeCard = $('#home-composer-card');
if (homeCard) {
  homeCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    homeCard.classList.add('drop-active');
  });
  homeCard.addEventListener('dragleave', () => homeCard.classList.remove('drop-active'));
  homeCard.addEventListener('drop', async (e) => {
    e.preventDefault();
    homeCard.classList.remove('drop-active');
    if (e.dataTransfer?.files?.length) {
      state.homeAttachments = await readFilesToAttachments(e.dataTransfer.files, state.homeAttachments);
      renderHomeWorkbench();
      toast(`已附加 ${e.dataTransfer.files.length} 个文件`);
    }
  });
}

$('#home-attach-bar').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-rm-att]');
  if (!btn) return;
  state.homeAttachments.splice(Number(btn.dataset.rmAtt), 1);
  renderHomeWorkbench();
});

$('#home-shard-items').addEventListener('input', () => {
  const n = $('#home-shard-items').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).length;
  $('#home-shard-count').textContent = `${n} 条`;
});

$('#btn-home-opts').addEventListener('click', () => $('#home-opts-bar').classList.toggle('hidden'));

const ANTI_QUESTION_SUFFIX =
  '\n\n【执行约束】请直接按你判断最优的专业默认方案执行并交付最终成品，无需反问确认；如遇非关键缺省项请自行采用合理默认值并在结尾简注。';

function collectHomePayload(dryRun = false) {
  const items = $('#home-shard-items').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  let promptTpl = $('#home-prompt').value.trim();
  const isCaptain = state.dispatchMode === 'captain';
  if (promptTpl && !isCaptain && state.homeAntiQuestion && !promptTpl.includes('【执行约束】')) {
    promptTpl = promptTpl + ANTI_QUESTION_SUFFIX;
  }
  const accIds = [...state.selectedMembers].filter((id) => !isCaptain || id !== state.captainAccountId);
  const staggerEnabled = $('#home-opt-stagger')?.checked !== false;
  const staggerSec = staggerEnabled && accIds.length >= 2 ? Number($('#home-opt-stagger-sec')?.value || 3) : 0;
  const maxConc = Number($('#home-opt-max-conc')?.value || 0);
  return {
    title: $('#home-batch-title').value.trim(),
    mode: state.dispatchMode,
    prompt_template: promptTpl,
    items: state.dispatchMode === 'shard' ? items : [],
    account_ids: accIds,
    stagger_seconds: staggerSec,
    max_concurrency: maxConc,
    ...(isCaptain
      ? {
          captain_account_id: state.captainAccountId,
          captain_max_rounds: state.captainMaxRounds,
          captain_confirm_plan: state.captainConfirmPlan,
        }
      : {}),
    use_isolated_thread: $('#home-opt-isolated').checked,
    download_media: $('#home-opt-media').checked,
    expect_media: state.homeMediaMode,
    attachments: dryRun ? [] : state.homeAttachments,
    wait_seconds: Number($('#home-opt-wait').value || (state.homeMediaMode ? 480 : 240)),
    dry_run: dryRun,
  };
}

$('#btn-home-dryrun').addEventListener('click', async () => {
  try {
    const payload = collectHomePayload(true);
    if (payload.account_ids.length === 0) {
      return toast(state.dispatchMode === 'captain' ? '请先选择至少 1 位非队长的执行队员' : '请先选择至少 1 位执行成员', 'err');
    }
    const res = await api('POST', '/api/batches', payload);
    const box = $('#home-dryrun-out');
    box.classList.remove('hidden');
    box.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    toast(err.message, 'err');
  }
});

async function submitHomeDispatch() {
  const prompt = $('#home-prompt').value.trim();
  if (!prompt && state.dispatchMode !== 'shard' && state.homeAttachments.length === 0) {
    return toast('请先输入要派发的指令或附带文件', 'err');
  }
  const payload = collectHomePayload(false);
  if (payload.account_ids.length === 0) {
    return toast(state.dispatchMode === 'captain' ? '请先选择至少 1 位非队长的执行队员' : '请先选择至少 1 位执行成员', 'err');
  }
  const btn = $('#btn-home-send');
  btn.disabled = true;
  try {
    if (!payload.title) {
      const base = prompt || (state.homeAttachments[0]?.filename ? `文件：${state.homeAttachments[0].filename}` : '批量任务');
      payload.title = (state.homeMediaMode ? '[出片] ' : '') + base.replace(/\s+/g, ' ').slice(0, 24) + (base.length > 24 ? '…' : '');
    }
    const { batch } = await api('POST', '/api/batches', payload);
    $('#home-prompt').value = '';
    $('#home-batch-title').value = '';
    $('#home-dryrun-out').classList.add('hidden');
    state.homeAttachments = [];
    state.batchDisplayMode = (batch.total_tasks || (batch.target_account_ids || []).length) >= 5 ? 'compact' : 'full';
    state.batchTriageFilter = 'all';
    state.selectedBatchTasks.clear();
    state.expandedBatchTasks.clear();
    toast(
      batch.mode === 'captain'
        ? `已交给队长「${batch.captain_state?.captain_name || '队长'}」统筹拆解并带队执行`
        : `已派发给 ${batch.total_tasks} 位成员执行`
    );
    state.activeBatchId = batch.id;
    switchView('batch');
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

$('#btn-home-send').addEventListener('click', submitHomeDispatch);
$('#home-prompt').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submitHomeDispatch();
});

$('#home-starters').addEventListener('click', async (e) => {
  if (e.target.closest('[data-save-current-preset]')) {
    const body = $('#home-prompt').value.trim();
    if (!body) return toast('请先在输入框写好提示词再存为模板', 'err');
    const title = prompt('给这条常用模板起个短标题（如：爆款短视频分镜）：', body.slice(0, 14));
    if (!title || !title.trim()) return;
    try {
      await api('POST', '/api/presets', {
        kind: 'dispatch',
        title: title.trim(),
        body,
        expect_media: state.homeMediaMode,
        anti_question: state.homeAntiQuestion,
      });
      toast(`已保存模板「${title.trim()}」`);
      await refreshOverview();
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }
  const btn = e.target.closest('[data-preset-id]');
  if (!btn) return;
  const preset = state.promptPresets.find((p) => p.id === btn.dataset.presetId);
  if (!preset) return;
  setMediaMode(Boolean(preset.expect_media));
  setAntiQuestion(Boolean(preset.anti_question));
  $('#home-prompt').value = preset.body;
  if (preset.body.includes('{{item}}')) {
    setHomeMode('shard');
    if (!$('#home-shard-items').value.trim()) {
      $('#home-shard-items').value = '主题 1\n主题 2';
      $('#home-shard-count').textContent = '2 条';
    }
  } else {
    setHomeMode('broadcast');
  }
  renderHomeWorkbench();
  $('#home-prompt').focus();
});

// Sidebar quick clicks
$('#side-quick-members').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-quick-chat]');
  if (btn) openChatAccount(btn.dataset.quickChat);
});
$('#side-recent-batches').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open-batch]');
  if (btn) {
    switchView('batch');
    loadBatchDetail(btn.dataset.openBatch, { resetSelection: true });
  }
});

// ---- Batch Command Center Delegated Events & Group Reply Dock ----

async function submitInlineReply(taskId) {
  const input = document.querySelector(`[data-inline-input="${CSS.escape(taskId)}"]`);
  const text = (input?.value || '').trim();
  if (!text) return toast('请输入要回复给该成员的内容', 'err');
  state.inlineReplyTaskId = null;
  try {
    await api('POST', `/api/tasks/${encodeURIComponent(taskId)}/followup`, { prompt: text });
    toast('已向该成员发出追问（保留上下文）');
    await loadBatchDetail(state.activeBatchId);
  } catch (err) {
    toast(err.message, 'err');
  }
}

$('#batch-detail-root').addEventListener('change', (e) => {
  const chk = e.target.closest('[data-task-select]');
  if (!chk) return;
  const tid = chk.dataset.taskSelect;
  if (chk.checked) state.selectedBatchTasks.add(tid);
  else state.selectedBatchTasks.delete(tid);
  chk.closest('[data-task-card]')?.classList.toggle('is-selected', chk.checked);
  renderBatchReplyDock();
});

$('#batch-detail-root').addEventListener('keydown', (e) => {
  const inp = e.target.closest('[data-inline-input]');
  if (!inp) return;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submitInlineReply(inp.dataset.inlineInput);
  } else if (e.key === 'Escape') {
    state.inlineReplyTaskId = null;
    renderBatchDetail();
  }
});

$('#batch-detail-root').addEventListener('click', async (e) => {
  const b = state.activeBatch;
  if (!b) return;

  const viewBtn = e.target.closest('[data-batch-view]');
  if (viewBtn) {
    state.batchDisplayMode = viewBtn.dataset.batchView;
    renderBatchDetail();
    return;
  }

  const triageBtn = e.target.closest('[data-triage]');
  if (triageBtn) {
    state.batchTriageFilter = triageBtn.dataset.triage;
    renderBatchDetail();
    return;
  }

  const selBtn = e.target.closest('[data-batch-sel]');
  if (selBtn) {
    const act = selBtn.dataset.batchSel;
    const tasks = b.tasks || [];
    const vis =
      state.batchTriageFilter === 'all'
        ? tasks
        : state.batchTriageFilter === 'starred'
          ? tasks.filter((t) => t.starred)
          : state.batchTriageFilter === 'unhandled'
            ? tasks.filter((t) => {
                const tr = classifyTask(t);
                const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, t));
                return hasAp || tr.key === 'waiting' || tr.key === 'failed' || (tr.key === 'done' && !t.starred);
              })
            : tasks.filter((t) => classifyTask(t).key === state.batchTriageFilter);
    const selectable = vis.filter((t) => t.status !== 'running' && t.status !== 'queued');
    if (act === 'visible') selectable.forEach((t) => state.selectedBatchTasks.add(t.id));
    else if (act === 'invert') {
      selectable.forEach((t) => {
        if (state.selectedBatchTasks.has(t.id)) state.selectedBatchTasks.delete(t.id);
        else state.selectedBatchTasks.add(t.id);
      });
    } else if (act === 'none') state.selectedBatchTasks.clear();
    renderBatchDetail();
    return;
  }

  const expBtn = e.target.closest('[data-task-toggle-expand]');
  if (expBtn) {
    const tid = expBtn.dataset.taskToggleExpand;
    if (state.expandedBatchTasks.has(tid)) state.expandedBatchTasks.delete(tid);
    else state.expandedBatchTasks.add(tid);
    renderBatchDetail();
    return;
  }

  if (e.target.closest('[data-goto-approvals]')) {
    switchView('approvals');
    return;
  }

  if (e.target.closest('#btn-open-focus-todo')) {
    const ids = (b.tasks || [])
      .filter((t) => {
        const k = classifyTask(t).key;
        const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, t));
        return hasAp || k === 'waiting' || k === 'failed';
      })
      .map((t) => t.id);
    openFocusQueue(ids);
    return;
  }

  if (e.target.closest('#btn-open-focus-all')) {
    openFocusQueue((b.tasks || []).map((t) => t.id));
    return;
  }

  if (e.target.closest('#btn-quick-default-all')) {
    const ids = (b.tasks || [])
      .filter((t) => {
        const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, t));
        return classifyTask(t).key === 'waiting' && !hasAp && !(t.pending_inputs || []).length && !t.has_secure_input;
      })
      .map((t) => t.id);
    if (ids.length === 0) return toast('当前没有纯文字反问的成员');
    const btn = $('#btn-quick-default-all');
    btn.disabled = true;
    try {
      const res = await api('POST', `/api/batches/${encodeURIComponent(b.id)}/followup`, {
        task_ids: ids,
        prompt: '不用再确认了，请按你判断最优的专业默认方案直接执行并交付最终成果。',
      });
      toast(`已一键向 ${res.dispatched} 位反问成员发出「按默认直接干」`);
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
    return;
  }

  if (e.target.closest('#btn-batch-approve-all')) {
    const items = getBatchApprovals(b.tasks || []);
    if (items.length === 0) return toast('本批次暂无待审批操作（无会话归属的审批请到「人工介入」单独处理）');
    if (!confirm(`确认「批准本次」本批次的 ${items.length} 条云电脑操作？`)) return;
    try {
      const res = await api('POST', '/api/approvals/decide-batch', { items, decision: 'allow_once' });
      const okIds = new Set((res.results || []).filter((r) => r.ok).map((r) => `${r.account_id}:${r.approval_id}`));
      state.approvals = state.approvals.filter((a) => !okIds.has(`${a.account_id}:${a.approval_id}`));
      updateApprovalBadge();
      renderBatchDetail();
      toast(`已原地批准本批次 ${res.decided} 条审批`);
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  if (e.target.closest('#btn-captain-takeover')) {
    const btn = $('#btn-captain-takeover');
    btn.disabled = true;
    btn.textContent = '队长接管中…';
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/takeover`, { max_rounds: 1 });
      toast('队长已接管本轮，正在自动巡检拍板并生成总报告…');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
      btn.innerHTML = `${icon('crown', 'ic-sm')} 请队长接管本轮`;
    }
    return;
  }

  if (e.target.closest('#btn-captain-approve')) {
    const btn = $('#btn-captain-approve');
    btn.disabled = true;
    btn.textContent = '发兵中…';
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/approve`, {});
      toast('已批准队长计划，全军并发执行中');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
    return;
  }

  if (e.target.closest('#btn-captain-resynth')) {
    const btn = $('#btn-captain-resynth');
    btn.disabled = true;
    btn.textContent = '汇总中…';
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/synthesize`, {});
      toast('队长正在重新验收与汇总总报告…');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
    return;
  }

  const capChatBtn = e.target.closest('[data-captain-chat]');
  if (capChatBtn) {
    await openChatAccount(capChatBtn.dataset.captainChat, capChatBtn.dataset.captainSession);
    return;
  }

  if (e.target.closest('#btn-batch-sync')) {
    const btn = $('#btn-batch-sync');
    btn.disabled = true;
    btn.textContent = '同步云端中…';
    try {
      const r = await api('POST', `/api/batches/${encodeURIComponent(b.id)}/sync`, {});
      toast(`已同步 ${r.synced} 位成员：新增 ${r.new_messages} 条汇报${r.choices_found ? `，捕获 ${r.choices_found} 位选项按钮` : ''}`);
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(`同步失败：${err.message}`, 'err');
    } finally {
      if ($('#btn-batch-sync')) {
        $('#btn-batch-sync').disabled = false;
        $('#btn-batch-sync').innerHTML = `${icon('refresh', 'ic-sm')} 同步云端回执`;
      }
    }
    return;
  }

  if (e.target.closest('#btn-batch-cancel')) {
    await api('POST', `/api/batches/${encodeURIComponent(b.id)}/cancel`);
    toast('已取消排队任务');
    await loadBatchDetail(b.id);
    return;
  }

  if (e.target.closest('#btn-batch-retry')) {
    await api('POST', `/api/batches/${encodeURIComponent(b.id)}/retry`);
    toast('已重新派发失败任务');
    await loadBatchDetail(b.id);
    return;
  }

  // Click a native Muse choice option pill -> send immediately without prompt popup!
  const choiceBtn = e.target.closest('[data-choice-task]');
  if (choiceBtn) {
    const tid = choiceBtn.dataset.choiceTask;
    const text = choiceBtn.dataset.choiceText;
    choiceBtn.disabled = true;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(tid)}/followup`, { prompt: text });
      toast(`已选定「${text.slice(0, 20)}」并继续执行`);
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      choiceBtn.disabled = false;
    }
    return;
  }

  const folBtn = e.target.closest('[data-task-followup]');
  if (folBtn) {
    const tid = folBtn.dataset.taskFollowup;
    state.inlineReplyTaskId = state.inlineReplyTaskId === tid ? null : tid;
    renderBatchDetail();
    return;
  }

  const inlineSend = e.target.closest('[data-inline-send]');
  if (inlineSend) {
    await submitInlineReply(inlineSend.dataset.inlineSend);
    return;
  }

  if (e.target.closest('[data-inline-cancel]')) {
    state.inlineReplyTaskId = null;
    renderBatchDetail();
    return;
  }

  const syncBtn = e.target.closest('[data-task-sync]');
  if (syncBtn) {
    syncBtn.disabled = true;
    syncBtn.textContent = '拉取中…';
    try {
      const r = await api('POST', `/api/tasks/${encodeURIComponent(syncBtn.dataset.taskSync)}/sync`);
      toast(r.updated ? `已同步到 ${r.new_count} 条新消息${r.choices_found ? '与选项' : ''}` : '云端暂无更新消息');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      syncBtn.disabled = false;
      syncBtn.innerHTML = `${icon('refresh', 'ic-sm')} 查新消息`;
    }
    return;
  }

  const cancelBtn = e.target.closest('[data-task-cancel]');
  if (cancelBtn) {
    cancelBtn.disabled = true;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(cancelBtn.dataset.taskCancel)}/cancel`);
      toast('已中止该成员执行');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      cancelBtn.disabled = false;
    }
    return;
  }

  const snapBtn = e.target.closest('[data-task-snap]');
  if (snapBtn) {
    const slot = root.querySelector(`[data-snap-slot="${CSS.escape(snapBtn.dataset.taskSnap)}"]`);
    if (slot) {
      if (!slot.classList.contains('hidden')) {
        slot.classList.add('hidden');
        return;
      }
      const src = `/api/accounts/${encodeURIComponent(snapBtn.dataset.snapAcc)}/browser-snapshot/${encodeURIComponent(snapBtn.dataset.snapAction)}?token=${encodeURIComponent(UI_TOKEN)}&_t=${Date.now()}`;
      slot.classList.remove('hidden');
      slot.innerHTML = `<div class="muted small">正在拉取云端浏览器实时画面…</div><img src="${src}" onload="this.previousElementSibling.textContent='云端浏览器当前画面（点击按钮可收起）'" onerror="this.previousElementSibling.textContent='当前画面暂不可用或任务已结束';this.remove()" />`;
    }
    return;
  }

  const starBtn = e.target.closest('[data-task-star]');
  if (starBtn) {
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(starBtn.dataset.taskStar)}/star`, {});
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  const batchSecBtn = e.target.closest('[data-batch-secure-task]');
  if (batchSecBtn) {
    const task = (b.tasks || []).find((x) => x.id === batchSecBtn.dataset.batchSecureTask);
    const card = task?.pending_inputs?.[Number(batchSecBtn.dataset.batchSecureIdx)];
    if (task && card) {
      openSecureInputModal({
        ...card,
        account_id: task.account_id,
        account_name: task.account_name,
        task_id: task.id,
        session_id: task.session_id,
      });
    }
    return;
  }

  const chromeBtn = e.target.closest('[data-task-chrome]');
  if (chromeBtn) {
    try {
      const targetUrl = chromeBtn.dataset.targetUrl || '';
      const r = await api('POST', `/api/accounts/${encodeURIComponent(chromeBtn.dataset.taskChrome)}/chrome/open`, { target_url: targetUrl });
      toast(r.autoLoggedIn ? '已自动注入登录态并直达独立 Chrome 安全页' : '已打开该成员独立 Chrome 窗口');
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  const rerunBtn = e.target.closest('[data-task-rerun]');
  if (rerunBtn) {
    const task = (b.tasks || []).find((x) => x.id === rerunBtn.dataset.taskRerun);
    const revised = prompt('单条重跑提示词（直接确定按原词重跑，也可微调）：', task?.prompt || '');
    if (revised === null) return;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(rerunBtn.dataset.taskRerun)}/rerun`, { prompt: revised.trim() });
      toast('已单独重跑这条任务');
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  const handoffBtn = e.target.closest('[data-task-handoff]');
  if (handoffBtn) {
    await openChatAccount(handoffBtn.dataset.taskHandoff, handoffBtn.dataset.taskSession);
  }
});

// Sticky Bottom Group Reply Dock Controls
$('#btn-dock-pick-waiting')?.addEventListener('click', () => {
  const b = state.activeBatch;
  if (!b) return;
  state.selectedBatchTasks.clear();
  for (const t of b.tasks || []) {
    if (classifyTask(t).key === 'waiting') state.selectedBatchTasks.add(t.id);
  }
  renderBatchDetail();
  if (state.selectedBatchTasks.size > 0) $('#batch-reply-input').focus();
});

$('#btn-dock-pick-done')?.addEventListener('click', () => {
  const b = state.activeBatch;
  if (!b) return;
  for (const t of b.tasks || []) {
    if (t.status !== 'running' && t.status !== 'queued') state.selectedBatchTasks.add(t.id);
  }
  renderBatchDetail();
});

$('#btn-dock-clear')?.addEventListener('click', () => {
  state.selectedBatchTasks.clear();
  renderBatchDetail();
});

$('#btn-batch-reply-media')?.addEventListener('click', () => {
  state.batchReplyExpectMedia = !state.batchReplyExpectMedia;
  $('#btn-batch-reply-media').classList.toggle('active', state.batchReplyExpectMedia);
});

$('#btn-batch-reply-attach')?.addEventListener('click', () => $('#batch-reply-file-input').click());
$('#batch-reply-file-input')?.addEventListener('change', async (e) => {
  state.batchReplyAttachments = await readFilesToAttachments(e.target.files, state.batchReplyAttachments);
  e.target.value = '';
  renderBatchReplyDock();
});
$('#batch-reply-attach-bar')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-rm-batch-att]');
  if (!btn) return;
  state.batchReplyAttachments.splice(Number(btn.dataset.rmBatchAtt), 1);
  renderBatchReplyDock();
});
const batchReplyCard = $('#batch-reply-card');
if (batchReplyCard) {
  batchReplyCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    batchReplyCard.classList.add('drop-active');
  });
  batchReplyCard.addEventListener('dragleave', () => batchReplyCard.classList.remove('drop-active'));
  batchReplyCard.addEventListener('drop', async (e) => {
    e.preventDefault();
    batchReplyCard.classList.remove('drop-active');
    if (e.dataTransfer?.files?.length) {
      state.batchReplyAttachments = await readFilesToAttachments(e.dataTransfer.files, state.batchReplyAttachments);
      renderBatchReplyDock();
      toast(`已附加 ${e.dataTransfer.files.length} 个文件`);
    }
  });
}

async function submitBatchGroupReply() {
  const b = state.activeBatch;
  if (!b) return;
  const prompt = $('#batch-reply-input').value.trim();
  if (!prompt && state.batchReplyAttachments.length === 0) {
    return toast('请先输入统一回话内容或附带新文件', 'err');
  }
  // If user didn't check any card manually, smartly auto-target waiting cards (or ask if none)
  let ids = [...state.selectedBatchTasks];
  if (ids.length === 0) {
    const waiting = (b.tasks || []).filter((t) => classifyTask(t).key === 'waiting').map((t) => t.id);
    if (waiting.length > 0 && confirm(`你尚未勾选卡片，是否直接群发给当前全部 ${waiting.length} 位「等你拍板」的成员？`)) {
      ids = waiting;
      ids.forEach((id) => state.selectedBatchTasks.add(id));
    } else {
      return toast('请先勾选至少 1 张成员卡片（或点「勾选全部等你拍板」）', 'err');
    }
  }
  const btn = $('#btn-batch-reply-send');
  btn.disabled = true;
  try {
    const atts = [...state.batchReplyAttachments];
    const res = await api('POST', `/api/batches/${encodeURIComponent(b.id)}/followup`, {
      task_ids: ids,
      prompt,
      attachments: atts,
      expect_media: state.batchReplyExpectMedia,
    });
    $('#batch-reply-input').value = '';
    state.batchReplyAttachments = [];
    toast(`已向 ${res.dispatched} 位成员同时发出统一追问（保留各自上下文）`);
    await loadBatchDetail(b.id);
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

$('#batch-quick-replies')?.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-quick-reply-id]');
  if (!chip) return;
  const preset = state.promptPresets.find((p) => p.id === chip.dataset.quickReplyId);
  if (!preset) return;
  $('#batch-reply-input').value = preset.body;
  if (preset.expect_media && !state.batchReplyExpectMedia) {
    state.batchReplyExpectMedia = true;
    $('#btn-batch-reply-media')?.classList.add('active');
  }
  $('#batch-reply-input').focus();
});

$('#btn-batch-reply-send')?.addEventListener('click', submitBatchGroupReply);
$('#batch-reply-input')?.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') submitBatchGroupReply();
});

// ---- Prefill Vault & Prompt Presets Management ----

function renderPrefillsAndPresets() {
  const pfList = $('#prefills-list');
  if (pfList) {
    if (state.prefills.length === 0) {
      pfList.innerHTML = `<div class="empty-soft" style="padding:20px">暂无已存预填档案。可在上方提前录入，或在弹窗填写安全卡时勾选「同时存入预填本」。</div>`;
    } else {
      pfList.innerHTML = state.prefills
        .map(
          (pf) => `
          <div class="proxy-row">
            <div style="min-width:0">
              <div style="font-weight:600">${esc(pf.label)} ${pf.domain_pattern ? `<span class="tag-chip token mono">${esc(pf.domain_pattern)}</span>` : ''}</div>
              <div class="muted small mono">${esc(pf.username_preview || '（未填账号）')} · ${pf.has_password ? `${icon('lock', 'ic-xs')} 已加密密码` : '无密码'}</div>
            </div>
            <button type="button" class="btn-warm-danger btn-sm" data-del-prefill="${esc(pf.id)}">删</button>
          </div>`
        )
        .join('');
    }
  }

  const preList = $('#presets-list');
  if (preList) {
    if (state.promptPresets.length === 0) {
      preList.innerHTML = `<div class="empty-soft" style="padding:20px">暂无模板</div>`;
    } else {
      preList.innerHTML = state.promptPresets
        .map(
          (p) => `
          <div class="proxy-row">
            <div style="min-width:0">
              <div style="font-weight:600">${esc(stripLeadingEmoji(p.title))} <span class="tag-chip">${p.kind === 'followup' ? '快捷回话' : '派单模板'}</span></div>
              <div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.body)}</div>
            </div>
            <button type="button" class="btn-warm-danger btn-sm" data-del-preset="${esc(p.id)}">删</button>
          </div>`
        )
        .join('');
    }
  }
}

$('#btn-goto-prefills')?.addEventListener('click', () => {
  switchView('settings');
  $$('#settings-subtabs .subtab-btn').forEach((b) => b.classList.toggle('active', b.dataset.subtab === 'prefills'));
  $$('.subtab-pane').forEach((p) => p.classList.toggle('active', p.id === 'subtab-prefills'));
});

$('#btn-save-prefill')?.addEventListener('click', async () => {
  const label = $('#pf-label').value.trim();
  const domain_pattern = $('#pf-domain').value.trim();
  const username = $('#pf-user').value.trim();
  const password = $('#pf-pass').value;
  if (!username && !password) return toast('请至少填写账号或密码', 'err');
  try {
    await api('POST', '/api/prefills', { label, domain_pattern, username, password });
    $('#pf-label').value = '';
    $('#pf-domain').value = '';
    $('#pf-user').value = '';
    $('#pf-pass').value = '';
    toast('已加密存入本机预填本');
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#prefills-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-del-prefill]');
  if (!btn) return;
  await api('DELETE', `/api/prefills/${encodeURIComponent(btn.dataset.delPrefill)}`);
  toast('已删除该预填档案');
  await refreshOverview();
});

$('#btn-save-preset')?.addEventListener('click', async () => {
  const kind = $('#pre-kind').value;
  const title = $('#pre-title').value.trim();
  const body = $('#pre-body').value.trim();
  if (!title || !body) return toast('请填写模板标题与内容', 'err');
  try {
    await api('POST', '/api/presets', { kind, title, body });
    $('#pre-title').value = '';
    $('#pre-body').value = '';
    toast('已保存模板');
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#presets-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-del-preset]');
  if (!btn) return;
  await api('DELETE', `/api/presets/${encodeURIComponent(btn.dataset.delPreset)}`);
  toast('已删除模板');
  await refreshOverview();
});

// ---- Approvals Events ----

$('#btn-approvals-refresh').addEventListener('click', () => refreshApprovals({ force: true }));

$('#btn-approvals-allow-all').addEventListener('click', async () => {
  if (!confirm(`确认「批准本次」列表中的全部 ${state.approvals.length} 项云电脑操作？`)) return;
  try {
    const res = await api('POST', '/api/approvals/decide-batch', { items: state.approvals, decision: 'allow_once' });
    const okIds = new Set((res.results || []).filter((r) => r.ok).map((r) => `${r.account_id}:${r.approval_id}`));
    state.approvals = state.approvals.filter((a) => !okIds.has(`${a.account_id}:${a.approval_id}`));
    updateApprovalBadge();
    renderApprovals();
    toast(`已批量批准 ${res.decided} 项操作`);
  } catch (err) {
    toast(err.message, 'err');
  }
});

function matchPrefillsForUrl(pageUrl) {
  let host = '';
  try {
    host = new URL(pageUrl || '').hostname.toLowerCase().replace(/^www\./, '');
  } catch {}
  return [...state.prefills].sort((a, b) => {
    const am = isDomainPatternMatch(host, a.domain_pattern) ? 1 : 0;
    const bm = isDomainPatternMatch(host, b.domain_pattern) ? 1 : 0;
    return bm - am;
  });
}

function openSecureInputModal(card) {
  state.activeSecureCard = card;
  const isOtp = Boolean(card.verification_code_label) || card.capture_kind === 'verification_code';
  $('#sec-card-title').innerHTML = `${icon('lock', 'ic-sm')} 安全输入卡 · 成员 ${esc(card.account_name || '')}`;
  $('#sec-card-subtitle').textContent = card.subtitle || card.title || '安全登录';
  $('#sec-card-url').textContent = card.page_url || '';

  $('#sec-card-otp-wrap').classList.toggle('hidden', !isOtp);
  $('#sec-card-cred-wrap').classList.toggle('hidden', isOtp);
  $('#sec-card-otp').value = '';
  $('#sec-card-user').value = '';
  $('#sec-card-pass').value = '';
  $('#sec-card-pass').type = 'password';
  $('#btn-sec-toggle-pass').textContent = '显示';
  $('#sec-card-persist').checked = true;
  if ($('#sec-card-save-prefill')) $('#sec-card-save-prefill').checked = true;

  // Populate 1-click encrypted prefill suggestions matching current domain
  const pfBar = $('#sec-card-prefill-bar');
  if (pfBar) {
    const list = isOtp ? [] : matchPrefillsForUrl(card.page_url);
    if (list.length === 0) {
      pfBar.classList.add('hidden');
      pfBar.innerHTML = '';
    } else {
      let host = '';
      try {
        host = new URL(card.page_url || '').hostname.toLowerCase().replace(/^www\./, '');
      } catch {}
      pfBar.classList.remove('hidden');
      pfBar.innerHTML =
        `<span class="muted">${icon('zap', 'ic-xs')} 一键预填：</span>` +
        list
          .slice(0, 5)
          .map((pf) => {
            const matched = isDomainPatternMatch(host, pf.domain_pattern);
            return `<button type="button" class="${matched ? 'btn-warm-primary' : 'group-pill'} btn-sm" data-use-prefill="${esc(pf.id)}">${matched ? icon('starFilled', 'ic-xs') + ' ' : ''}${esc(pf.label)} (${esc(pf.username_preview || '已加密')})</button>`;
          })
          .join('');
    }
  }

  if (isOtp) {
    $('#sec-card-otp-label').textContent = card.verification_code_label || '验证码';
  } else {
    $('#sec-card-user-label').textContent = card.username_label || '账号 / 邮箱';
    $('#sec-card-pass-label').textContent = card.password_label || '密码';
  }
  $('#modal-secure-input').classList.remove('hidden');
  setTimeout(() => (isOtp ? $('#sec-card-otp') : $('#sec-card-user')).focus(), 40);
}

$('#sec-card-prefill-bar')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-use-prefill]');
  if (!btn) return;
  try {
    const { prefill } = await api('POST', `/api/prefills/${encodeURIComponent(btn.dataset.usePrefill)}/reveal`);
    $('#sec-card-user').value = prefill.username || '';
    $('#sec-card-pass').value = prefill.password || '';
    toast(`已从本机加密预填本填入「${prefill.label}」，请核对后点提交`);
  } catch (err) {
    toast(err.message, 'err');
  }
});

function closeSecureInputModal() {
  $('#sec-card-otp').value = '';
  $('#sec-card-user').value = '';
  $('#sec-card-pass').value = '';
  state.activeSecureCard = null;
  $('#modal-secure-input').classList.add('hidden');
}

async function submitSecureInputCard() {
  const card = state.activeSecureCard;
  if (!card) return;
  const isOtp = Boolean(card.verification_code_label) || card.capture_kind === 'verification_code';
  const payload = {
    page_url: card.page_url || '',
    capture_authorization: card.id || '',
    session_id: card.session_id || '',
    task_id: card.task_id || '',
    persist: $('#sec-card-persist').checked,
    save_to_prefill: !isOtp && Boolean($('#sec-card-save-prefill')?.checked),
    prefill_label: card.subtitle || '',
  };
  if (isOtp) {
    payload.verification_code = $('#sec-card-otp').value.trim();
    if (!payload.verification_code) return toast('请输入验证码', 'err');
  } else {
    payload.username = $('#sec-card-user').value.trim();
    payload.password = $('#sec-card-pass').value;
    if (!payload.username && !payload.password) return toast('请输入账号/邮箱或密码', 'err');
  }

  const btn = $('#btn-submit-secure-input');
  btn.disabled = true;
  btn.textContent = '加密提交中…';
  try {
    await api('POST', `/api/accounts/${encodeURIComponent(card.account_id)}/credentials-capture`, payload);
    const accName = card.account_name || '';
    state.pendingInputs = state.pendingInputs.filter(
      (c) => !(c.account_id === card.account_id && (card.id ? c.id === card.id : c.page_url === card.page_url))
    );
    closeSecureInputModal();
    updateApprovalBadge();
    renderApprovals();
    toast(`已加密提交至「${accName}」云端保险库，云主机将自动继续执行`);
    if (state.view === 'batch' && state.activeBatchId) await loadBatchDetail(state.activeBatchId);
    if (!$('#modal-focus-queue')?.classList.contains('hidden')) {
      renderFocusQueue();
    }
  } catch (err) {
    toast(`提交失败：${err.message}`, 'err');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${icon('lock', 'ic-sm')} 安全提交并继续`;
  }
}

$('#btn-close-secure-modal')?.addEventListener('click', closeSecureInputModal);
$('#btn-cancel-secure-modal')?.addEventListener('click', closeSecureInputModal);
$('#btn-submit-secure-input')?.addEventListener('click', submitSecureInputCard);
$('#btn-sec-toggle-pass')?.addEventListener('click', () => {
  const el = $('#sec-card-pass');
  const show = el.type === 'password';
  el.type = show ? 'text' : 'password';
  $('#btn-sec-toggle-pass').textContent = show ? '隐藏' : '显示';
});
$('#btn-sec-fallback-chrome')?.addEventListener('click', async () => {
  const card = state.activeSecureCard;
  if (!card) return;
  closeSecureInputModal();
  try {
    const r = await api('POST', `/api/accounts/${encodeURIComponent(card.account_id)}/chrome/open`, {
      target_url: card.capture_url || '',
    });
    toast(r.autoLoggedIn ? '已自动注入登录态并打开独立 Chrome' : '已打开独立 Chrome 窗口');
  } catch (err) {
    toast(err.message, 'err');
  }
});
$('#sec-card-pass')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitSecureInputCard();
});
$('#sec-card-otp')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitSecureInputCard();
});

$('#approvals-root').addEventListener('click', async (e) => {
  const secBtn = e.target.closest('[data-ap-secure-idx]');
  if (secBtn) {
    const card = state.pendingInputs[Number(secBtn.dataset.apSecureIdx)];
    if (card) openSecureInputModal(card);
    return;
  }
  const gotoBatch = e.target.closest('[data-ap-goto-batch]');
  if (gotoBatch) {
    switchView('batch');
    loadBatchDetail(gotoBatch.dataset.apGotoBatch, { resetSelection: true });
    return;
  }
  const snapBtn = e.target.closest('[data-ap-snap]');
  if (snapBtn) {
    const slot = $('#approvals-root').querySelector(`[data-snap-slot="${CSS.escape(snapBtn.dataset.apSnap)}"]`);
    if (slot) {
      if (!slot.classList.contains('hidden')) {
        slot.classList.add('hidden');
        return;
      }
      const src = `/api/accounts/${encodeURIComponent(snapBtn.dataset.snapAcc)}/browser-snapshot/${encodeURIComponent(snapBtn.dataset.snapAction)}?token=${encodeURIComponent(UI_TOKEN)}&_t=${Date.now()}`;
      slot.classList.remove('hidden');
      slot.innerHTML = `<div class="muted small">正在拉取云端浏览器实时画面…</div><img src="${src}" onload="this.previousElementSibling.textContent='云端浏览器当前画面（点击按钮可收起）'" onerror="this.previousElementSibling.textContent='当前画面暂不可用或已过期';this.remove()" />`;
    }
    return;
  }
  const chromeBtn = e.target.closest('[data-ap-chrome]');
  if (chromeBtn) {
    const targetUrl = chromeBtn.dataset.targetUrl || '';
    const r = await api('POST', `/api/accounts/${encodeURIComponent(chromeBtn.dataset.apChrome)}/chrome/open`, { target_url: targetUrl });
    toast(r.autoLoggedIn ? '已自动注入该号登录态并直达独立 Chrome 安全卡' : '已打开该成员独立 Chrome 窗口');
    return;
  }
  const btn = e.target.closest('[data-ap-decide]');
  if (!btn) return;
  const idx = Number(btn.closest('[data-ap-idx]').dataset.apIdx);
  const ap = state.approvals[idx];
  if (!ap) return;
  btn.disabled = true;
  try {
    await api('POST', `/api/accounts/${encodeURIComponent(ap.account_id)}/approvals/${encodeURIComponent(ap.approval_id)}/decide`, {
      decision: btn.dataset.apDecide,
      allow_always_scope: ap.allow_always_scope,
      message_revision: ap.message_revision,
    });
    state.approvals = state.approvals.filter((x) => !(x.account_id === ap.account_id && x.approval_id === ap.approval_id));
    updateApprovalBadge();
    renderApprovals();
    toast(`已对「${ap.account_name}」提交审批结果`);
  } catch (err) {
    toast(`审批失败：${err.message}`, 'err');
    btn.disabled = false;
  }
});

// ---- Modals & Members Events ----

$$('[data-close-modal]').forEach((btn) =>
  btn.addEventListener('click', () => $(`#${btn.dataset.closeModal}`).classList.add('hidden'))
);

function syncAccountProxyModalFields() {
  const mode = $('#m-acc-proxy-mode').value;
  $('#m-acc-proxy-pool-wrap').classList.toggle('hidden', mode !== 'pool');
  $('#m-acc-proxy-custom-wrap').classList.toggle('hidden', mode !== 'custom');
}

function openAccountModal(account = null) {
  $('#modal-acc-title').textContent = account ? `成员设置：${account.name}` : '新增家族成员';
  $('#m-acc-id').value = account?.id || '';
  $('#m-acc-name').value = account?.name || '';
  $('#m-acc-group').value = account?.group_name || (state.memberRoleTab === 'reserve' ? '预备役' : '批量军团');
  $('#m-acc-pool-role').value = account ? (isReserveAccount(account) ? 'reserve' : 'active') : state.memberRoleTab === 'reserve' ? 'reserve' : 'active';
  $('#m-acc-token-tag').value = account ? getTokenTag(account) : '';
  $('#m-acc-notes').value = account?.notes || '';
  $('#m-acc-cookie').value = '';
  $('#m-acc-proxy-url').value = '';

  const poolSel = $('#m-acc-proxy-id');
  poolSel.innerHTML = state.proxies.length
    ? state.proxies.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')
    : '<option value="">代理池为空，请先去「网络与设置」配置</option>';

  $('#m-acc-proxy-mode').value = account?.proxy_mode || 'direct';
  if (account?.proxy_id) poolSel.value = account.proxy_id;
  syncAccountProxyModalFields();
  $('#modal-account').classList.remove('hidden');
}

function syncBatchImportRoleDefaults() {
  const role = $('#m-batch-pool-role').value;
  if (role === 'reserve') {
    if ($('#m-batch-group').value === '批量军团' || !$('#m-batch-group').value.trim()) {
      $('#m-batch-group').value = '预备役';
    }
    $('#m-batch-auto-proxy').checked = false;
  } else {
    if ($('#m-batch-group').value === '预备役' || !$('#m-batch-group').value.trim()) {
      $('#m-batch-group').value = '批量军团';
    }
    $('#m-batch-auto-proxy').checked = true;
  }
}

$('#m-acc-proxy-mode').addEventListener('change', syncAccountProxyModalFields);
$('#m-batch-pool-role').addEventListener('change', syncBatchImportRoleDefaults);
$('#btn-open-add-account').addEventListener('click', () => openAccountModal(null));
$('#btn-open-batch-import').addEventListener('click', () => {
  $('#m-batch-result').textContent = '';
  $('#m-batch-file-name').textContent = '也可直接粘贴到下方文本框';
  $('#m-batch-pool-role').value = state.memberRoleTab === 'reserve' ? 'reserve' : 'reserve';
  syncBatchImportRoleDefaults();
  $('#modal-batch').classList.remove('hidden');
});

$$('#member-role-tabs .role-tab').forEach((btn) =>
  btn.addEventListener('click', () => {
    state.memberRoleTab = btn.dataset.roleTab;
    renderMembers();
  })
);
$('#btn-batch-pick-file').addEventListener('click', () => $('#m-batch-file').click());
$('#m-batch-file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const content = await f.text();
  $('#m-batch-text').value = content;
  $('#m-batch-file-name').textContent = `已载入：${f.name}（${(content.length / 1024).toFixed(1)} KB）`;
  e.target.value = '';
});

$('#acc-search').addEventListener('input', renderMembers);
$('#acc-group-filter').addEventListener('change', renderMembers);

$('#btn-save-account').addEventListener('click', async () => {
  const id = $('#m-acc-id').value;
  const tokTag = $('#m-acc-token-tag').value.trim();
  const poolRole = $('#m-acc-pool-role').value === 'reserve' ? 'reserve' : 'active';
  const payload = {
    name: $('#m-acc-name').value.trim(),
    group_name: $('#m-acc-group').value.trim() || (poolRole === 'reserve' ? '预备役' : '批量军团'),
    pool_role: poolRole,
    tags: tokTag ? [tokTag] : [],
    notes: $('#m-acc-notes').value.trim(),
    proxy_mode: $('#m-acc-proxy-mode').value,
    proxy_id: $('#m-acc-proxy-mode').value === 'pool' ? $('#m-acc-proxy-id').value : null,
    proxy_url: $('#m-acc-proxy-mode').value === 'custom' ? $('#m-acc-proxy-url').value.trim() : '',
  };
  const ck = $('#m-acc-cookie').value.trim();
  if (ck) payload.cookie = ck;

  try {
    if (id) {
      await api('PATCH', `/api/accounts/${encodeURIComponent(id)}`, payload);
      toast('已保存成员设置');
    } else {
      await api('POST', '/api/accounts', payload);
      toast(poolRole === 'reserve' ? '已加入预备役' : '已新增正式成员');
    }
    $('#modal-account').classList.add('hidden');
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-do-batch-import').addEventListener('click', async () => {
  const text = $('#m-batch-text').value.trim();
  if (!text) return toast('请先选择文件或粘贴成员清单', 'err');
  const poolRole = $('#m-batch-pool-role').value === 'reserve' ? 'reserve' : 'active';
  try {
    const res = await api('POST', '/api/accounts/batch-import', {
      text,
      pool_role: poolRole,
      default_group: $('#m-batch-group').value.trim() || (poolRole === 'reserve' ? '预备役' : '批量军团'),
      auto_assign_proxy: poolRole === 'active' && $('#m-batch-auto-proxy').checked,
      update_existing: $('#m-batch-update-dup').checked,
    });
    const roleTxt = poolRole === 'reserve' ? '预备役' : '正式编队';
    $('#m-batch-result').textContent =
      `导入至「${roleTxt}」完成：新增 ${res.created.length}，更新 ${res.updated.length}，跳过 ${res.skipped.length}，错误 ${res.errors.length}` +
      (res.errors.length ? '\n' + res.errors.slice(0, 5).join('\n') : '');
    toast(`已导入${roleTxt}：新增 ${res.created.length}，更新 ${res.updated.length}`);
    if (poolRole === 'reserve' && res.created.length > 0) state.memberRoleTab = 'reserve';
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-refresh-quotas').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '拉取额度中…';
  try {
    const includeReserve = state.memberRoleTab !== 'active';
    const res = await api('POST', '/api/accounts/refresh-quotas', { include_reserve: includeReserve });
    toast(`已同步 ${res.refreshed}/${res.total} 位成员实时额度`);
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '刷新全员额度';
  }
});

$('#btn-check-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '全员测活中…';
  try {
    const res = await api('POST', '/api/accounts/check-all');
    toast(`已完成 ${res.checked} 位成员测活`);
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '全员测活';
  }
});

async function autoAssignProxies() {
  try {
    const res = await api('POST', '/api/proxies/auto-assign', { include_main: false });
    toast(`已按地区打散分配给 ${res.assigned} 位批量成员（主力组保持未动）`);
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
}
$('#btn-auto-assign-proxies').addEventListener('click', autoAssignProxies);
$('#btn-auto-assign-proxies-2').addEventListener('click', autoAssignProxies);

$('#accounts-grid').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('[data-acc-id]').dataset.accId;
  const acc = state.accounts.find((a) => a.id === id);
  const act = btn.dataset.act;

  try {
    if (act === 'edit') openAccountModal(acc);
    else if (act === 'chat') await openChatAccount(id);
    else if (act === 'check') {
      btn.disabled = true;
      btn.textContent = '测活中';
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/check`);
      const qTxt = typeof r.auth?.quota?.remaining_percent === 'number' ? ` · 剩余 ${r.auth.quota.remaining_percent}%` : '';
      toast(r.ok ? `${acc.name}：在线就绪${qTxt}` : `${acc.name}：${r.error}`, r.ok ? 'ok' : 'err');
      await refreshOverview();
    } else if (act === 'revive') {
      await openReviveModal(id);
    } else if (act === 'revive-check') {
      btn.disabled = true;
      btn.textContent = '复测中…';
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/check`);
      if (r.ok) {
        if (isReserveAccount(acc)) {
          await api('POST', `/api/accounts/${encodeURIComponent(id)}/promote`, { auto_assign_proxy: false });
        }
        state.selectedMembers.add(id);
        toast(`「${acc.name}」复活成功，已恢复在线并重新入列`);
      } else {
        toast(`「${acc.name}」尚未通过复核：${r.error}`, 'err');
      }
      await refreshOverview();
    } else if (act === 'chrome-login') {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/chrome/login`, { close_after_capture: false });
      const tzTip = r.timezone ? `（已对齐时区 ${r.timezone} · ${r.lang}）` : '';
      toast(r.proxyNote || `已打开「${acc.name}」的独立 Chrome 窗口${tzTip}`);
      await refreshOverview();
    } else if (act === 'promote') {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/promote`, { auto_assign_proxy: true });
      toast(`「${r.account.name}」已转正入编并分配独立线路`);
      state.selectedMembers.add(id);
      await refreshOverview();
    } else if (act === 'demote') {
      if (!confirm(`将「${acc.name}」退居预备役？\n其已完成的任务成果、视频/图片成片与聊天记录会 100% 完整保留在本机，同时释放占用的独立代理端口。`)) return;
      await api('POST', `/api/accounts/${encodeURIComponent(id)}/demote`, { release_proxy: true });
      state.selectedMembers.delete(id);
      toast(`「${acc.name}」已退居预备役（历史工作全部保留）`);
      await refreshOverview();
    } else if (act === 'replace-reserve') {
      if (!confirm(`用预备役成员顶替「${acc.name}」？\n• 「${acc.name}」的全部历史任务、成片与对话 100% 保留\n• 原独立代理端口自动无缝移交给顶替的预备役成员`)) return;
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/replace-with-reserve`, {});
      state.selectedMembers.delete(id);
      state.selectedMembers.add(r.promoted.id);
      toast(`已由「${r.promoted.name}」顶替「${r.retired.name}」入编，原线路已无缝接管`);
      await refreshOverview();
    } else if (act === 'delete') {
      if (!confirm(`确定移除「${acc.name}」？\n放心：其已完成的历史任务记录、下载的成片文件与聊天记录仍会 100% 保留在本机。`)) return;
      await api('DELETE', `/api/accounts/${encodeURIComponent(id)}`);
      state.selectedMembers.delete(id);
      toast(`已移除 ${acc.name}（历史作品已保留）`);
      await refreshOverview();
    }
  } catch (err) {
    toast(err.message, 'err');
    await refreshOverview();
  }
});

// ---- Direct Chat Events ----

$('#chat-session-select').addEventListener('change', async (e) => {
  state.chatSessionId = e.target.value;
  if (!state.chatAccountId) return;
  const data = await api('GET', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/messages?session_id=${encodeURIComponent(state.chatSessionId)}`);
  state.chatMessages = data.messages || [];
  renderChatMessages();
});

$('#btn-chat-new-thread').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  const title = prompt('新旁聊标题：', '新话题') || '新话题';
  try {
    const res = await api('POST', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/sessions`, { title });
    await openChatAccount(state.chatAccountId, res.session_id);
    toast('已新建隔离旁聊');
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-chat-sync').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  try {
    const res = await api('GET', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/messages?sync=1&session_id=${encodeURIComponent(state.chatSessionId)}`);
    state.chatMessages = (res.messages || []).map((m) => ({ ...m, media: [] }));
    renderChatMessages();
    toast(`已同步远端 ${state.chatMessages.length} 条记录`);
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-chat-computer').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  try {
    const res = await api('GET', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/computer`);
    alert(JSON.stringify(res.context, null, 2).slice(0, 3000));
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-chat-open-chrome').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  try {
    await api('POST', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/chrome/open`, {});
    toast('已打开该成员专属独立 Chrome');
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-chat-attach').addEventListener('click', () => $('#chat-file-input').click());
$('#chat-file-input').addEventListener('change', async (e) => {
  state.chatAttachments = await readFilesToAttachments(e.target.files, state.chatAttachments);
  e.target.value = '';
  renderAttachBar($('#chat-attach-bar'), state.chatAttachments, 'data-rm-chat-att');
});
$('#chat-attach-bar')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-rm-chat-att]');
  if (!btn) return;
  state.chatAttachments.splice(Number(btn.dataset.rmChatAtt), 1);
  renderAttachBar($('#chat-attach-bar'), state.chatAttachments, 'data-rm-chat-att');
});
const chatCard = $('#chat-composer-card');
if (chatCard) {
  chatCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    chatCard.classList.add('drop-active');
  });
  chatCard.addEventListener('dragleave', () => chatCard.classList.remove('drop-active'));
  chatCard.addEventListener('drop', async (e) => {
    e.preventDefault();
    chatCard.classList.remove('drop-active');
    if (e.dataTransfer?.files?.length) {
      state.chatAttachments = await readFilesToAttachments(e.dataTransfer.files, state.chatAttachments);
      renderAttachBar($('#chat-attach-bar'), state.chatAttachments, 'data-rm-chat-att');
      toast(`已附加 ${e.dataTransfer.files.length} 个文件`);
    }
  });
}

async function sendDirectChat() {
  if (!state.chatAccountId) return toast('请先选择左侧家族成员', 'err');
  const prompt = $('#chat-input').value.trim();
  if (!prompt && state.chatAttachments.length === 0) return;
  $('#chat-input').value = '';
  const btn = $('#btn-chat-send');
  btn.disabled = true;
  const bar = $('#chat-progress-bar');
  bar.classList.remove('hidden');
  bar.textContent = state.chatAttachments.length ? '正在上传文件并发送给成员…' : '正在发给成员思考中…';
  try {
    const atts = [...state.chatAttachments];
    state.chatAttachments = [];
    renderAttachBar($('#chat-attach-bar'), state.chatAttachments, 'data-rm-chat-att');
    await api('POST', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/chat`, {
      prompt,
      session_id: state.chatSessionId || null,
      attachments: atts,
    });
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    bar.classList.add('hidden');
  }
}

$('#btn-chat-send').addEventListener('click', sendDirectChat);
$('#chat-input').addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') sendDirectChat();
});

// ---- Clash & Proxy Pool Events ----

$('#clash-profile-select').addEventListener('change', renderClashNodesPreview);
$('#clash-max-nodes').addEventListener('input', renderClashNodesPreview);
$('#clash-base-port').addEventListener('input', renderClashNodesPreview);

$('#btn-clash-scan').addEventListener('click', async () => {
  try {
    await scanClashProfiles();
    toast(`已扫描到 ${state.clashProfiles.length} 份 Clash 配置`);
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-clash-start').addEventListener('click', async (e) => {
  if (!$('#clash-profile-select').value) await scanClashProfiles();
  const uid = $('#clash-profile-select').value;
  if (!uid) return toast('未找到可用 Clash 配置', 'err');
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '启动中…';
  try {
    const res = await api('POST', '/api/clash/start', {
      profile_uids: [uid],
      base_port: Number($('#clash-base-port').value || 17901),
      max_nodes: Number($('#clash-max-nodes').value || 0),
      sync_to_pool: $('#clash-sync-pool').checked,
      auto_assign_accounts: $('#clash-auto-assign').checked,
    });
    state.clashStatus = res.clash;
    toast(`已启动 ${res.clash.count} 个独立端口`);
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    renderClashPanel();
  }
});

$('#btn-clash-stop').addEventListener('click', async () => {
  const res = await api('POST', '/api/clash/stop');
  state.clashStatus = res.clash;
  toast('已停止 Clash 独立分流');
  await refreshOverview();
});

$('#btn-proxies-test-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '测速中…';
  try {
    const res = await api('POST', '/api/proxies/test-all');
    toast(`检测完成：${res.ok_count}/${res.tested} 连通`);
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '批量测出口';
  }
});

$('#proxy-presets').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-preset-url]');
  if (!btn) return;
  const box = $('#proxy-bulk-input');
  const line = `${btn.dataset.presetLabel} | ${btn.dataset.presetUrl}`;
  box.value = box.value.trim() ? `${box.value.trim()}\n${line}` : line;
});

$('#btn-proxy-test-draft').addEventListener('click', async () => {
  const first = $('#proxy-bulk-input').value.split(/\r?\n/).map((s) => s.trim()).find((s) => s && !s.startsWith('#'));
  if (!first) return toast('请先填写一行代理地址', 'err');
  const url = first.includes('|') ? first.split('|')[1].trim() : first;
  $('#proxy-test-out').textContent = '正在测试连通性…';
  try {
    const r = await api('POST', '/api/proxies/test', { url });
    const purityTxt = r.ip_type === 'residential' ? '住宅/ISP（推荐）' : r.ip_type === 'mobile' ? '移动网络' : r.ip_type === 'datacenter' ? '机房/高风控' : '未知性质';
    $('#proxy-test-out').innerHTML = `<span style="color:var(--ok);display:inline-flex;align-items:center;gap:5px">${icon('checkCircle', 'ic-sm')} 连通：${esc(purityTxt)} · ${esc(r.exit_region || maskIp(r.exit_ip))} · ${r.latency_ms}ms${r.exit_timezone ? ` · ${esc(r.exit_timezone)}` : ''}${r.isp_org ? ` · ${esc(r.isp_org)}` : ''}</span>`;
  } catch (err) {
    $('#proxy-test-out').innerHTML = `<span style="color:var(--danger);display:inline-flex;align-items:center;gap:5px">${icon('xCircle', 'ic-sm')} 失败：${esc(err.message)}</span>`;
  }
});

$('#btn-proxy-import').addEventListener('click', async () => {
  const bulk = $('#proxy-bulk-input').value.trim();
  if (!bulk) return toast('请输入至少一条代理', 'err');
  try {
    const res = await api('POST', '/api/proxies', { bulk });
    toast(`已加入 ${res.created.length} 条代理`);
    if (res.created.length) $('#proxy-bulk-input').value = '';
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#proxies-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-px-act]');
  if (!btn) return;
  const id = btn.closest('[data-proxy-id]').dataset.proxyId;
  if (btn.dataset.pxAct === 'test') {
    btn.disabled = true;
    btn.textContent = '测中';
    try {
      const r = await api('POST', `/api/proxies/${encodeURIComponent(id)}/test`);
      const pTxt = r.ip_type === 'residential' ? '[住宅/ISP]' : r.ip_type === 'datacenter' ? '[机房/高风控]' : r.ip_type === 'mobile' ? '[移动]' : '';
      toast(r.ok ? `连通 ${pTxt}：${r.exit_region || maskIp(r.exit_ip)} (${r.latency_ms}ms)` : `不可达：${r.error}`, r.ok ? 'ok' : 'err');
      await refreshOverview();
    } catch (err) {
      toast(`测试失败：${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '测试';
    }
  } else if (btn.dataset.pxAct === 'delete') {
    await api('DELETE', `/api/proxies/${encodeURIComponent(id)}`);
    toast('已删除代理');
    await refreshOverview();
  }
});

// ---- Security & MCP Actions ----

$('#btn-toggle-token').addEventListener('click', () => {
  const el = $('#sec-api-token');
  const reveal = el.type === 'password';
  el.type = reveal ? 'text' : 'password';
  $('#btn-toggle-token').textContent = reveal ? '隐藏' : '显示';
  renderSecuritySnippets(reveal);
});
$('#btn-copy-token').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#sec-api-token').value);
  toast('已复制 API Token');
});
$('#btn-rotate-token').addEventListener('click', async () => {
  if (!confirm('轮换后旧 Token 立即失效，需同步更新扩展与 MCP 配置，继续？')) return;
  await api('POST', '/api/settings/rotate-token');
  toast('已生成新 Token，正在刷新控制台会话…');
  setTimeout(() => location.reload(), 300);
});
$('#btn-copy-mcp').addEventListener('click', async () => {
  const realJson = state.settings ? JSON.stringify(state.settings.mcp_config, null, 2) : $('#sec-mcp-config').textContent;
  await navigator.clipboard.writeText(realJson);
  toast('已复制包含真实 Token 的 MCP 配置');
});

// ---- SSE Real-time Sync ----

function connectSse() {
  const es = new EventSource(`/api/events?token=${encodeURIComponent(UI_TOKEN)}`);
  const ind = $('#sse-status');
  es.addEventListener('connected', () => {
    ind.classList.remove('off');
    ind.querySelector('span:last-child').textContent = '实时在线';
  });
  es.onerror = () => {
    ind.classList.add('off');
    ind.querySelector('span:last-child').textContent = '重连中';
  };
  es.addEventListener('overview.refresh', () => refreshOverview().catch(() => {}));
  es.addEventListener('proxies.updated', () => refreshOverview().catch(() => {}));
  es.addEventListener('approvals.synced', (ev) => {
    const d = JSON.parse(ev.data);
    if (Array.isArray(d.approvals)) state.approvals = d.approvals;
    if (Array.isArray(d.pending_inputs)) state.pendingInputs = d.pending_inputs;
    if (d.scanned_at) state.approvalsScannedAt = d.scanned_at;
    if (typeof d.duration_ms === 'number') state.approvalsDurationMs = d.duration_ms;
    updateApprovalBadge();
    if (state.view === 'approvals') renderApprovals();
  });
  es.addEventListener('approvals.changed', (ev) => {
    try {
      const d = JSON.parse(ev.data || '{}');
      if (d.account_id && d.approval?.approval_id) {
        const acc = state.accounts.find((a) => a.id === d.account_id);
        const item = {
          ...d.approval,
          account_id: d.account_id,
          account_name: acc?.name || d.approval.account_name || d.account_id,
          group_name: acc?.group_name || '',
        };
        state.approvals = [...state.approvals.filter((x) => !(x.account_id === item.account_id && x.approval_id === item.approval_id)), item];
        updateApprovalBadge();
        if (state.view === 'approvals') renderApprovals();
        return;
      }
    } catch {}
    if (state.view === 'approvals') refreshApprovals({ force: false, silent: true }).catch(() => {});
  });
  es.addEventListener('account.updated', (ev) => {
    const { account } = JSON.parse(ev.data);
    const idx = state.accounts.findIndex((a) => a.id === account.id);
    if (idx >= 0) state.accounts[idx] = { ...state.accounts[idx], ...account };
    else state.accounts.push(account);
    renderHomeWorkbench();
    renderMembers();
    renderSidebarLists();
  });
  es.addEventListener('chrome.captured', () => {
    toast('已自动捕获 Muse 登录态');
    refreshOverview().catch(() => {});
  });
  es.addEventListener('account.revived', (ev) => {
    const d = JSON.parse(ev.data || '{}');
    toast(`成员「${d.account_name || ''}」复活成功，已恢复在线`);
    if (state.reviveAccountId && d.account_id === state.reviveAccountId) {
      state.reviveSuccess = true;
      renderReviveModal();
    }
    refreshOverview().catch(() => {});
  });
  es.addEventListener('task.progress', (ev) => {
    const d = JSON.parse(ev.data);
    state.taskProgress.set(d.task_id, d.message);
    if (d.stage === 'approval_needed') state.taskApprovalFlags.add(d.task_id);
    if (state.view === 'batch' && state.activeBatchId === d.batch_id) renderBatchDetail();
  });
  es.addEventListener('task.updated', (ev) => {
    const d = JSON.parse(ev.data);
    state.taskApprovalFlags.delete(d.task?.id);
    if (state.view === 'batch' && state.activeBatchId === d.batch_id) loadBatchDetail(d.batch_id).catch(() => {});
  });
  es.addEventListener('batch.updated', (ev) => {
    const { batch } = JSON.parse(ev.data);
    const idx = state.batches.findIndex((b) => b.id === batch.id);
    if (idx >= 0) state.batches[idx] = batch;
    else state.batches.unshift(batch);
    renderSidebarLists();
    if (state.view === 'batch' && state.activeBatchId === batch.id) {
      state.activeBatch = batch;
      renderBatchDetail();
    }
  });
  es.addEventListener('chat.progress', (ev) => {
    const d = JSON.parse(ev.data);
    if (d.account_id === state.chatAccountId) {
      const bar = $('#chat-progress-bar');
      bar.classList.remove('hidden');
      bar.innerHTML = `${icon('clock', 'ic-sm')} ${esc(d.message)}`;
    }
  });
  es.addEventListener('chat.message', (ev) => {
    const d = JSON.parse(ev.data);
    if (d.account_id === state.chatAccountId && String(d.message?.session_id || '') === String(state.chatSessionId || '')) {
      state.chatMessages.push(d.message);
      renderChatMessages();
    }
  });
}

// ---- Round-2 Focus Queue Modal (Inbox Zero One-By-One Handler) ----

function openFocusQueue(taskIds) {
  if (!Array.isArray(taskIds) || taskIds.length === 0) return toast('当前没有待处理成员');
  state.focusQueueIds = [...taskIds];
  state.focusQueueIdx = 0;
  state.focusQueueHandled = new Set();
  $('#modal-focus-queue').classList.remove('hidden');
  renderFocusQueue();
}

function closeFocusQueue() {
  $('#modal-focus-queue').classList.add('hidden');
  state.focusQueueIds = [];
}

function advanceFocusQueue(markHandledTaskId = null) {
  if (markHandledTaskId) state.focusQueueHandled.add(markHandledTaskId);
  const remaining = state.focusQueueIds.filter((id) => !state.focusQueueHandled.has(id));
  if (remaining.length === 0) {
    state.focusQueueIdx = state.focusQueueIds.length;
    renderFocusQueue();
    return;
  }
  const curId = state.focusQueueIds[state.focusQueueIdx];
  let nextIdx = state.focusQueueIds.findIndex((id, i) => i > state.focusQueueIdx && !state.focusQueueHandled.has(id));
  if (nextIdx < 0) {
    nextIdx = state.focusQueueIds.findIndex((id) => !state.focusQueueHandled.has(id) && id !== curId);
  }
  if (nextIdx < 0) nextIdx = state.focusQueueIds.indexOf(remaining[0]);
  state.focusQueueIdx = Math.max(0, nextIdx);
  renderFocusQueue();
}

function renderFocusQueue() {
  const modal = $('#modal-focus-queue');
  if (!modal || modal.classList.contains('hidden')) return;
  const b = state.activeBatch;
  const body = $('#fq-body');
  const foot = $('#fq-foot');
  const total = state.focusQueueIds.length;
  const doneCount = state.focusQueueHandled.size;

  if (!b || total === 0 || doneCount >= total || state.focusQueueIdx >= total) {
    $('#fq-title').innerHTML = `${icon('checkCircle', 'ic-sm')} 本批次待办已清零`;
    $('#fq-progress').textContent = `${total} / ${total}`;
    body.innerHTML = `<div class="rv-ok-banner" style="text-align:center;padding:28px 18px">${icon('checkCircle', 'ic-md')} 已经一口气处理完本批次全部 ${total} 位成员！正在后台执行的成员完成后会自动同步回来。</div>`;
    foot.innerHTML = `<button type="button" class="btn-warm-primary" id="btn-fq-done-close">回到批次总览</button>`;
    $('#btn-fq-done-close')?.addEventListener('click', closeFocusQueue);
    return;
  }

  const tid = state.focusQueueIds[state.focusQueueIdx];
  const t = (b.tasks || []).find((x) => x.id === tid);
  if (!t) {
    advanceFocusQueue(tid);
    return;
  }
  const tr = classifyTask(t);
  const memberApprovals = state.approvals.filter((ap) => approvalBelongsToTask(ap, t));
  const pendingCards = Array.isArray(t.pending_inputs) ? t.pending_inputs : [];
  const choices = Array.isArray(t.choices) ? t.choices : [];
  const fPresets = state.promptPresets.filter((p) => p.kind === 'followup').slice(0, 4);

  $('#fq-title').innerHTML = `${icon('target', 'ic-sm')} 专注处理 · 成员 ${esc(t.account_name)}`;
  $('#fq-progress').textContent = `第 ${state.focusQueueIdx + 1} / ${total} 位（已清 ${doneCount}）`;

  body.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div class="deliv-who">
        <div class="avatar-sm" style="${avatarStyle(t.account_name)}">${esc(initialChar(t.account_name))}</div>
        <div>
          <strong>${esc(t.account_name)}</strong>
          ${t.item_text ? `<span class="tag-chip" style="margin-left:6px">${esc(t.item_text.slice(0, 36))}</span>` : ''}
        </div>
      </div>
      <span class="status-badge ${tr.cls}">${esc(tr.label)}</span>
    </div>

    ${
      memberApprovals.length > 0
        ? memberApprovals
            .map(
              (ap, idx) => `
              <div class="deliv-approval-alert">
                <div>
                  <strong>${icon('flag', 'ic-sm')} 云电脑待审批：</strong>${esc(ap.title)}
                  ${ap.domain ? `<div class="muted small mono">${esc(ap.domain)}</div>` : ''}
                </div>
                <div class="btn-group">
                  <button type="button" class="btn-warm-primary btn-sm" data-fq-ap="${idx}" data-fq-dec="allow_once">${icon('check', 'ic-sm')} 批准本次</button>
                  <button type="button" class="btn-warm-danger btn-sm" data-fq-ap="${idx}" data-fq-dec="deny">${icon('x', 'ic-sm')} 拒绝</button>
                </div>
              </div>`
            )
            .join('')
        : ''
    }

    ${
      pendingCards.length > 0
        ? pendingCards
            .map(
              (card, idx) => `
              <div class="secure-banner">
                <div>
                  <strong>${icon('lock', 'ic-sm')} ${esc(card.subtitle || card.title || '安全输入卡')}</strong>
                  <div class="muted small">${esc(card.page_url || '')}</div>
                </div>
                <button type="button" class="btn-warm-primary btn-sm" data-fq-sec="${idx}">${icon('lock', 'ic-sm')} 原位预填并提交</button>
              </div>`
            )
            .join('')
        : ''
    }

    <div class="fq-section-label">成员当前汇报</div>
    <div class="fq-reply-box">${esc(t.reply_text || t.error_message || '（尚无正文回复）')}</div>

    ${
      choices.length > 0
        ? `<div class="fq-section-label">点选选项（点击即发送并自动切下一位）</div>
           <div class="choice-strip">${choices
             .flatMap((w) => w.options || [])
             .map((opt) => `<button type="button" class="choice-pill" data-fq-choice="${esc(opt)}">${icon('circleDot', 'ic-xs')} ${esc(opt)}</button>`)
             .join('')}</div>`
        : ''
    }

    <div class="fq-section-label">一句快捷回话（点击即发送并自动切下一位）</div>
    <div class="quick-reply-strip">
      ${fPresets
        .map((p) => `<button type="button" class="quick-reply-chip" data-fq-quick="${esc(p.body)}">${icon(presetIconName(p.title), 'ic-xs')} ${esc(stripLeadingEmoji(p.title))}</button>`)
        .join('')}
    </div>

    <div class="inline-reply-row">
      <input id="fq-custom-input" class="clean-input" placeholder="或直接给「${esc(t.account_name)}」回一句（⌘+Enter 发送并自动看下一位）…" />
      <button type="button" class="btn-warm-primary btn-sm" id="btn-fq-send">${icon('arrowUp', 'ic-sm')} 发送并下一位</button>
    </div>
  `;

  foot.innerHTML = `
    <button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-handoff" style="margin-right:auto">进单聊接管</button>
    <button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-rerun">${icon('refresh', 'ic-sm')} 重跑此号</button>
    <button type="button" class="btn-warm btn-sm" id="btn-fq-star">${t.starred ? `${icon('starFilled', 'ic-sm')} 已采纳 · 下一位` : `${icon('star', 'ic-sm')} 采纳并下一位`}</button>
    <button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-skip">跳过 ${icon('arrowRight', 'ic-xs')}</button>
  `;

  async function sendFqReply(promptText) {
    const text = String(promptText || '').trim();
    if (!text) return toast('请输入回话内容', 'err');
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(t.id)}/followup`, { prompt: text });
      toast(`已回复「${t.account_name}」，自动切换下一位`);
      advanceFocusQueue(t.id);
      loadBatchDetail(b.id).catch(() => {});
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  body.querySelectorAll('[data-fq-choice]').forEach((btn) =>
    btn.addEventListener('click', () => sendFqReply(btn.dataset.fqChoice))
  );
  body.querySelectorAll('[data-fq-quick]').forEach((btn) =>
    btn.addEventListener('click', () => sendFqReply(btn.dataset.fqQuick))
  );
  body.querySelectorAll('[data-fq-ap]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const ap = memberApprovals[Number(btn.dataset.fqAp)];
      if (!ap) return;
      btn.disabled = true;
      try {
        await api('POST', `/api/accounts/${encodeURIComponent(ap.account_id)}/approvals/${encodeURIComponent(ap.approval_id)}/decide`, {
          decision: btn.dataset.fqDec,
          allow_always_scope: ap.allow_always_scope,
          message_revision: ap.message_revision,
        });
        state.approvals = state.approvals.filter((x) => !(x.account_id === ap.account_id && x.approval_id === ap.approval_id));
        updateApprovalBadge();
        toast(`已处理「${t.account_name}」云电脑审批`);
        if (memberApprovals.length <= 1 && pendingCards.length === 0) advanceFocusQueue(t.id);
        else renderFocusQueue();
      } catch (err) {
        toast(err.message, 'err');
        btn.disabled = false;
      }
    })
  );
  body.querySelectorAll('[data-fq-sec]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const card = pendingCards[Number(btn.dataset.fqSec)];
      if (!card) return;
      openSecureInputModal({
        ...card,
        account_id: t.account_id,
        account_name: t.account_name,
        task_id: t.id,
        session_id: t.session_id,
      });
    })
  );
  $('#btn-fq-send')?.addEventListener('click', () => sendFqReply($('#fq-custom-input')?.value));
  $('#fq-custom-input')?.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      sendFqReply($('#fq-custom-input')?.value);
    }
  });
  $('#btn-fq-star')?.addEventListener('click', async () => {
    try {
      if (!t.starred) await api('POST', `/api/tasks/${encodeURIComponent(t.id)}/star`, { starred: true });
      advanceFocusQueue(t.id);
      loadBatchDetail(b.id).catch(() => {});
    } catch (err) {
      toast(err.message || '标星保存失败，请重试', 'err');
    }
  });
  $('#btn-fq-skip')?.addEventListener('click', () => {
    const remaining = state.focusQueueIds.filter((id) => !state.focusQueueHandled.has(id));
    if (remaining.length <= 1) {
      toast('已跳过（这是当前最后一位未处理成员，可稍后再处理）');
      return;
    }
    advanceFocusQueue(null);
  });
  $('#btn-fq-rerun')?.addEventListener('click', async () => {
    await api('POST', `/api/tasks/${encodeURIComponent(t.id)}/rerun`, { prompt: t.prompt });
    toast(`已重跑「${t.account_name}」`);
    advanceFocusQueue(t.id);
    loadBatchDetail(b.id).catch(() => {});
  });
  $('#btn-fq-handoff')?.addEventListener('click', async () => {
    closeFocusQueue();
    await openChatAccount(t.account_id, t.session_id || '');
  });
}

$('#btn-fq-close')?.addEventListener('click', closeFocusQueue);
$('#btn-fq-prev')?.addEventListener('click', () => {
  if (state.focusQueueIdx > 0) {
    state.focusQueueIdx -= 1;
    renderFocusQueue();
  }
});
$('#btn-fq-next')?.addEventListener('click', () => {
  if (state.focusQueueIdx < state.focusQueueIds.length - 1) {
    state.focusQueueIdx += 1;
    renderFocusQueue();
  }
});

// ---- Guided Account Revival Assistant Modal (人性化一键复活向导) ----

async function openReviveModal(accountId) {
  state.reviveAccountId = accountId;
  state.reviveInfo = null;
  state.reviveSuccess = false;
  $('#modal-revive').classList.remove('hidden');
  $('#rv-title').innerHTML = `${icon('lifebuoy', 'ic-sm')} 复活向导 · 加载中…`;
  $('#rv-body').innerHTML = `<div class="empty-soft">正在读取该成员的专属邮箱与代理线路信息…</div>`;
  $('#rv-foot').innerHTML = '';
  try {
    const { account } = await api('POST', `/api/accounts/${encodeURIComponent(accountId)}/revive-info`, {});
    state.reviveInfo = account;
    renderReviveModal();
  } catch (err) {
    toast(err.message, 'err');
    closeReviveModal();
  }
}

function closeReviveModal() {
  $('#modal-revive').classList.add('hidden');
  state.reviveAccountId = null;
  state.reviveInfo = null;
  state.reviveSuccess = false;
}

function getNextFlaggedId(currentId) {
  const flagged = state.accounts.filter((a) => isFlaggedAccount(a));
  if (flagged.length === 0) return null;
  const idx = flagged.findIndex((a) => a.id === currentId);
  if (idx >= 0 && flagged.length > 1) return flagged[(idx + 1) % flagged.length].id;
  return flagged.find((a) => a.id !== currentId)?.id || null;
}

function renderReviveModal() {
  const info = state.reviveInfo;
  if (!info) return;
  const flagged = state.accounts.filter((a) => isFlaggedAccount(a));
  const pos = flagged.findIndex((a) => a.id === info.id);
  const nextId = getNextFlaggedId(info.id);
  const nextAcc = nextId ? state.accounts.find((a) => a.id === nextId) : null;

  $('#rv-title').innerHTML = `${icon('lifebuoy', 'ic-sm')} 复活向导 · 成员 ${esc(info.name)}`;
  $('#rv-progress').textContent = flagged.length > 0 ? `待复活 ${pos >= 0 ? pos + 1 : 1} / ${flagged.length}` : '已全部在线';
  const nextTopBtn = $('#btn-rv-next');
  if (nextTopBtn) {
    nextTopBtn.classList.toggle('hidden', !nextAcc);
    if (nextAcc) nextTopBtn.innerHTML = `下一位 (${esc(nextAcc.name)}) ${icon('arrowRight', 'ic-xs')}`;
  }

  const proxyOptions = state.proxies
    .map((p) => {
      const tag = p.ip_type === 'residential' ? '住宅' : p.ip_type === 'datacenter' ? '机房' : '';
      return `<option value="${esc(p.id)}" ${p.id === info.proxy_id ? 'selected' : ''}>${tag ? `[${tag}] ` : ''}${esc(p.label)}</option>`;
    })
    .join('');

  $('#rv-body').innerHTML = `
    ${
      state.reviveSuccess
        ? `<div class="rv-ok-banner">${icon('checkCircle', 'ic-sm')} 成员「${esc(info.name)}」已经复活上线，并自动恢复可派单状态！</div>`
        : ''
    }

    <div class="rv-step">
      <div class="rv-step-title">
        <span>① 确认该号专属邮箱（浏览器要求输邮箱时直接粘贴，不用再猜！）</span>
        ${info.has_pickup_url ? `<a class="btn-warm btn-sm" href="${esc(info.pickup_url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;white-space:nowrap;flex-shrink:0">${icon('mail', 'ic-sm')} 打开收件页查验证码</a>` : ''}
      </div>
      ${
        info.email
          ? `<div class="rv-email-row">
              <span>${esc(info.email)}</span>
              <button type="button" class="btn-warm-primary btn-sm" id="btn-rv-copy-email" style="white-space:nowrap;flex-shrink:0">${icon('copy', 'ic-sm')} 复制邮箱</button>
            </div>`
          : `<div class="muted small">当前未记录该号邮箱（可点右下角「编辑成员」或在备注中补充邮箱）。</div>`
      }
      ${
        !info.has_pickup_url
          ? `<div class="muted small" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span>${icon('spark', 'ic-xs')} 若验证需要邮箱验证码，可重新载入你的原 <code>.txt</code> 清单自动加密补齐全部成员的收件链接（不会重复建号）。</span>
              <button type="button" class="text-btn" id="btn-rv-import-pickup">${icon('folder', 'ic-xs')} 载入 .txt 补齐取件链接</button>
            </div>`
          : `<div class="muted small">${icon('lock', 'ic-xs')} 取件收件链接已使用本机 AES-256-GCM 加密保管，点右上角按钮即可直接查看该号收到的验证码。</div>`
      }
    </div>

    <div class="rv-step">
      <div class="rv-step-title">
        <span>② 出口线路与自动时区对齐</span>
        ${ipPurityBadge(info.ip_type)}
      </div>
      <div class="muted small">
        当前线路：<strong>${esc(info.proxy_masked || '直连（主出口）')}</strong> · Chrome 启动时自动对齐时区 <code>${esc(info.locale?.timezone || 'America/Los_Angeles')}</code> / 语言 <code>${esc(info.locale?.lang || 'en-US')}</code>
      </div>
      ${
        info.ip_type === 'datacenter' || /台湾|台灣|\bTW\b/i.test(`${info.proxy_masked || ''} ${info.exit_region || ''}`)
          ? `<div class="muted small" style="color:var(--warn)">${icon('alertTriangle', 'ic-xs')} 当前绑定的是共享机房或高风控区节点，建议在下方换一条干净独享静态住宅代理再复活，以免过完验证又弹复核。</div>`
          : ''
      }
      ${
        state.proxies.length > 0
          ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="muted small">顺手换一条代理再开浏览器（可选）：</span>
              <select id="rv-proxy-select" class="clean-input select-auto" style="flex:1!important;min-width:220px">
                <option value="">保持当前线路不变</option>
                ${proxyOptions}
              </select>
            </div>`
          : ''
      }
    </div>

    <div class="rv-step">
      <div class="rv-step-title"><span>③ 启动独立 Chrome 完成验证 → 自动恢复上线</span></div>
      <div class="muted small">点下方按钮会：<strong>自动复制邮箱到剪贴板 + 打开该号独立 Chrome + 自动注入旧登录态并尝试预填邮箱框</strong>。你在弹窗里完成 Meta 官方验证后，后台会自动复测复活（也可以直接点「我已验证，立即复测」）。</div>
    </div>
  `;

  $('#rv-foot').innerHTML = `
    <button type="button" class="btn-warm-ghost" id="btn-rv-demote" style="margin-right:auto">先退预备役（保留成果）</button>
    <button type="button" class="btn-warm" id="btn-rv-check">${icon('checkCircle', 'ic-sm')} 我已验证，立即复测</button>
    ${
      state.reviveSuccess && nextAcc
        ? `<button type="button" class="btn-warm-primary" id="btn-rv-go-next">继续复活下一位 (${esc(nextAcc.name)}) ${icon('arrowRight', 'ic-xs')}</button>`
        : `<button type="button" class="btn-warm-primary" id="btn-rv-launch">${icon('globe', 'ic-sm')} 启动独立 Chrome 去验证</button>`
    }
  `;

  $('#btn-rv-copy-email')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(info.email);
    toast(`已复制「${info.name}」的邮箱，直接粘贴即可`);
  });
  $('#btn-rv-import-pickup')?.addEventListener('click', () => {
    closeReviveModal();
    $('#m-batch-update-dup').checked = true;
    $('#modal-batch').classList.remove('hidden');
    toast('勾选「相同 Cookie 或邮箱时自动刷新」载入原 .txt 即可加密补齐所有取件链接');
  });
  $('#btn-rv-launch')?.addEventListener('click', async () => {
    const chosenProxyId = $('#rv-proxy-select')?.value || '';
    if (info.email) {
      navigator.clipboard.writeText(info.email).catch(() => {});
    }
    const btn = $('#btn-rv-launch');
    btn.disabled = true;
    btn.textContent = '正在启动独立 Chrome…';
    try {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/revive`, {
        ...(chosenProxyId ? { proxy_id: chosenProxyId } : {}),
      });
      toast(`已启动「${info.name}」独立 Chrome（时区 ${r.timezone}，邮箱已自动复制到剪贴板并尝试预填）`);
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      if ($('#btn-rv-launch')) {
        $('#btn-rv-launch').disabled = false;
        $('#btn-rv-launch').innerHTML = `${icon('globe', 'ic-sm')} 重新激活独立 Chrome`;
      }
    }
  });
  $('#btn-rv-check')?.addEventListener('click', async () => {
    const btn = $('#btn-rv-check');
    btn.disabled = true;
    btn.textContent = '复测中…';
    try {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/check`);
      if (r.ok) {
        const curAcc = state.accounts.find((a) => a.id === info.id);
        if (curAcc && isReserveAccount(curAcc)) {
          await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/promote`, { auto_assign_proxy: false });
        }
        state.reviveSuccess = true;
        state.selectedMembers.add(info.id);
        toast(`成员「${info.name}」复活成功，已恢复上线`);
        await refreshOverview();
        renderReviveModal();
      } else {
        toast(`「${info.name}」尚未通过复核：${r.error}`, 'err');
        btn.disabled = false;
        btn.innerHTML = `${icon('checkCircle', 'ic-sm')} 我已验证，立即复测`;
      }
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
      btn.innerHTML = `${icon('checkCircle', 'ic-sm')} 我已验证，立即复测`;
    }
  });
  $('#btn-rv-demote')?.addEventListener('click', async () => {
    await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/demote`, { release_proxy: true });
    toast(`已将「${info.name}」退入预备役（历史成果全部保留）`);
    await refreshOverview();
    const nxt = getNextFlaggedId(info.id);
    if (nxt) await openReviveModal(nxt);
    else closeReviveModal();
  });
  $('#btn-rv-go-next')?.addEventListener('click', () => nextAcc && openReviveModal(nextAcc.id));
}

$('#btn-rv-close')?.addEventListener('click', closeReviveModal);
$('#btn-rv-next')?.addEventListener('click', () => {
  const nxt = getNextFlaggedId(state.reviveAccountId);
  if (nxt) openReviveModal(nxt);
});

// Boot
initTheme();
refreshOverview()
  .then(() => {
    connectSse();
    // Silently warm approvals cache in background only if server hasn't scanned yet
    if (!state.approvalsScannedAt || Date.now() - state.approvalsScannedAt > 45_000) {
      refreshApprovals({ force: false, silent: true }).catch(() => {});
    }
  })
  .catch((err) => toast(`初始化失败: ${err.message}`, 'err'));
