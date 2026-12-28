/**
 * MuseFamily (缪缪世家) · Multi-Agent Studio Frontend Controller
 * Features:
 *   - Auto-detected Bilingual UI (EN / 中文) with 1-click toggle
 *   - 0-Account Instant 5-Agent Sandbox Demo (POST /api/demo/run)
 *   - 1-Click Local Browser Session Auto-Detect (POST /api/accounts/detect-local)
 *   - 1-Account Multi-Role Captain Mode + 2–20+ Isolated Squad Orchestration
 *   - Inbox-Zero Focus Queue, Human Review Center, Encrypted Prefill Vault & MCP Config
 */
import { icon, stripLeadingEmoji, stripAllEmoji, presetIconName } from './icons.js';
import {
  getLang,
  setLang,
  t,
  tx,
  DEMO_SCENARIOS,
  localizePreset,
  localizeGroupName,
  isPrimaryGroup,
  localizeProxyPresetLabel,
  applyStaticI18n,
} from './i18n.js';

const UI_TOKEN = document.querySelector('meta[name="musehub-token"]')?.content || '';

const state = {
  view: 'home', // home | batch | chat | members | approvals | settings
  sseState: 'connecting', // connecting | online | reconnecting
  selectedDemoPreset: 'saas_audit',
  demoRunning: false,
  detectingLocal: false,
  accounts: [],
  proxies: [],
  presets: [],
  conflicts: { conflicts: [], conflictedAccountIds: [] },
  workers: { total_workers: 0, busy_workers: 0 },
  batches: [],
  activeBatchId: null,
  activeBatch: null,
  batchDisplayMode: 'compact', // compact | full | gallery
  batchTriageFilter: 'all', // all | waiting | unhandled | running | done | starred | failed
  selectedBatchTasks: new Set(),
  expandedBatchTasks: new Set(),
  inlineReplyTaskId: null,
  batchReplyAttachments: [],
  batchReplyExpectMedia: false,
  memberRoleTab: 'active', // active | flagged | reserve | all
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
  tokenRevealed: false,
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

function initialChar(name = 'M') {
  const fallback = getLang() === 'zh' ? '缪' : 'M';
  const s = String(name || fallback).trim();
  if (/^\d{1,3}$/.test(s)) return s;
  return s ? s[0].toUpperCase() : fallback;
}

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * XSS-safe lightweight Markdown renderer.
 * Every raw text token is escaped via esc() before structural HTML tags are emitted.
 */
function renderInlineMd(rawLine) {
  const codeSlots = [];
  const withPlaceholders = String(rawLine ?? '').replace(/`([^`\n]+)`/g, (_, code) => {
    const token = `\u0000CODE${codeSlots.length}\u0000`;
    codeSlots.push(`<code class="md-inline">${esc(code)}</code>`);
    return token;
  });

  let safe = esc(withPlaceholders);
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');

  return safe.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSlots[Number(idx)] || '');
}

function renderSafeMarkdown(rawText) {
  const src = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
  if (!src) return '';

  const lines = src.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (/^\s*```/.test(line)) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre class="md-code"><code>${esc(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Markdown table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => renderInlineMd(c.trim()));
      const headers = parseCells(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const thHtml = headers.map((h) => `<th>${h}</th>`).join('');
      const trHtml = bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
        .join('');
      blocks.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table></div>`
      );
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = Math.min(4, Math.max(2, hMatch[1].length + 1));
      blocks.push(`<h${lvl}>${renderInlineMd(hMatch[2].trim())}</h${lvl}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(renderInlineMd(lines[i].replace(/^\s*>\s?/, '')));
        i += 1;
      }
      blocks.push(`<blockquote>${qLines.join('<br/>')}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMd(lines[i].replace(/^\s*[-*•]\s+/, ''))}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMd(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      pLines.push(renderInlineMd(lines[i]));
      i += 1;
    }
    blocks.push(`<p>${pLines.join('<br/>')}</p>`);
  }

  return `<div class="md-rich">${blocks.join('')}</div>`;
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
  const regionMap = [
    { re: /美国|\bUS\b|Los Angeles|Seattle|San Jose|New York/i, en: 'US', zh: '美国' },
    { re: /日本|\bJP\b|Tokyo|Osaka/i, en: 'JP', zh: '日本' },
    { re: /新加坡|\bSG\b|Singapore/i, en: 'SG', zh: '新加坡' },
    { re: /台湾|台灣|\bTW\b|Taipei/i, en: 'TW', zh: '台湾' },
    { re: /英国|\bGB\b|\bUK\b|London/i, en: 'UK', zh: '英国' },
    { re: /德国|\bDE\b|Germany|Frankfurt/i, en: 'DE', zh: '德国' },
    { re: /香港|\bHK\b|Hong Kong/i, en: 'HK', zh: '香港' },
    { re: /韩国|\bKR\b|Seoul/i, en: 'KR', zh: '韩国' },
  ];
  for (const r of regionMap) {
    if (r.re.test(txt)) return getLang() === 'zh' ? r.zh : r.en;
  }
  return acc.proxy_mode === 'direct' ? tx('Direct', '主出口') : '';
}

function ipPurityBadge(ipType, riskScore = null) {
  if (ipType === 'residential') {
    return `<span class="tag-chip ip-res" title="${esc(tx('Clean static ISP / residential egress', '干净静态 ISP 网络出口'))}">${icon('home', 'ic-xs')}<span>${esc(tx('Static ISP', '静态 ISP'))}</span></span>`;
  }
  if (ipType === 'mobile') {
    return `<span class="tag-chip ip-res" title="${esc(tx('Mobile carrier egress', '移动蜂窝网络出口'))}">${icon('smartphone', 'ic-xs')}<span>${esc(tx('Mobile', '移动网络'))}</span></span>`;
  }
  if (ipType === 'datacenter') {
    const scoreTxt = typeof riskScore === 'number' ? (getLang() === 'zh' ? ` · 评分 ${riskScore}` : ` · ${riskScore}`) : '';
    return `<span class="tag-chip ip-dc" title="${esc(tx('Shared datacenter / cloud hosting IP', '共享数据中心 / 云主机出口'))}">${icon('building', 'ic-xs')}<span>${esc(tx('Datacenter', '数据中心'))}${esc(scoreTxt)}</span></span>`;
  }
  return '';
}

function isReserveAccount(acc) {
  return acc?.pool_role === 'reserve' || acc?.enabled === false;
}

function isFlaggedAccount(acc) {
  return acc?.status === 'checkpoint_required' || acc?.status === 'auth_expired';
}

function getEnabledAccounts() {
  return state.accounts.filter((a) => !isReserveAccount(a));
}

function getReadyAccounts() {
  return state.accounts.filter((a) => !isReserveAccount(a) && a.has_cookie && !isFlaggedAccount(a));
}

function getTokenTag(acc) {
  const tags = Array.isArray(acc.tags) ? acc.tags : [];
  return tags[0] || '';
}

function parseTokenCapacity(acc) {
  const lbl = String(acc?.quota?.topup_label || '');
  const m = lbl.match(/\(([\d.]+)\s*([BMK])\s*tokens?\s*left\)/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  const millions = unit === 'B' ? val * 1000 : unit === 'M' ? val : val / 1000;
  if (millions < 10) return null;
  if (getLang() === 'en') {
    if (millions >= 1000) {
      const b = (millions / 1000).toFixed(1).replace(/\.0$/, '');
      return { millions, label: `${b}B` };
    }
    return { millions, label: `${Math.round(millions)}M` };
  }
  const yi = millions / 100;
  const clean = Number.isInteger(yi) ? String(yi) : yi.toFixed(1).replace(/\.0$/, '');
  return { millions, label: `${clean}亿` };
}

function formatTotalCapacity(accounts) {
  const totalM = accounts.reduce((acc, a) => acc + (parseTokenCapacity(a)?.millions || 0), 0);
  if (totalM <= 0) return null;
  if (getLang() === 'en') {
    if (totalM >= 1000) return `${(totalM / 1000).toFixed(1).replace(/\.0$/, '')}B`;
    return `${Math.round(totalM)}M`;
  }
  const yi = totalM / 100;
  return Number.isInteger(yi) ? `${yi} 亿` : `${yi.toFixed(1).replace(/\.0$/, '')} 亿`;
}

function statusLabel(status) {
  const map = {
    online: tx('Online', '在线就绪'),
    idle: tx('Signed In', '已就绪'),
    busy: tx('Running', '执行中'),
    checkpoint_required: tx('Verify Session', '待会话复核'),
    needs_login: tx('Needs Sign-In', '待登录'),
    auth_expired: tx('Session Expired', '会话过期'),
    proxy_error: tx('Route Error', '路由异常'),
    vm_unavailable: tx('Waking VM', '云主机唤醒中'),
    error: tx('Error', '异常'),
    queued: tx('Queued', '排队中'),
    running: tx('Running', '进行中'),
    completed: tx('Completed', '已完成'),
    partial: tx('Partial', '部分完成'),
    failed: tx('Failed', '失败'),
    cancelled: tx('Cancelled', '已取消'),
  };
  return map[status] || status;
}

function localizeStatusDetail(acc) {
  const raw = String(acc?.status_detail || '').trim();
  if (!raw) return acc?.has_cookie ? tx('Ready', '已就绪') : tx('Needs sign-in', '待登录');
  if (getLang() === 'en') {
    if (/安全复核|一键复活|checkpoint/i.test(raw)) return 'Session verification required (paused safely)';
    if (/已就绪|在线/i.test(raw)) return 'Session verified & ready';
    if (/待登录/i.test(raw)) return 'Awaiting browser sign-in';
    if (/登录失效|过期/i.test(raw)) return 'Session expired — refresh credentials';
  }
  return raw.replace(/一键复活/g, '恢复会话').replace(/风控/g, '保护');
}

function localizeConflictMessage(msg = '') {
  const s = String(msg || '');
  if (getLang() === 'en') {
    const sameExit = s.match(/(\d+)\s*个.*共用同一出口/);
    if (sameExit) return `${sameExit[1]} active agents share the same network egress`;
    if (/直连/.test(s)) return 'Multiple active agents use direct connection — isolated proxy routing is recommended';
  }
  return s.replace(/风控/g, '限流');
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
      toast(tx('Session token rotated — refreshing console…', '控制台令牌已更新，正在自动刷新页面…'), 'err');
      setTimeout(() => window.location.reload(), 600);
    }
    const err = new Error(data.error || `HTTP ${resp.status}`);
    err.code = data.code || '';
    err.data = data;
    throw err;
  }
  return data;
}

// ---- Theme & Language ----

function renderThemeButton() {
  const cur = document.documentElement.dataset.theme || 'light';
  const btn = $('#btn-theme-toggle');
  if (!btn) return;
  btn.innerHTML =
    cur === 'dark'
      ? `${icon('sun', 'ic-xs')}<span>${esc(t('theme.light'))}</span>`
      : `${icon('moon', 'ic-xs')}<span>${esc(t('theme.dark'))}</span>`;
  btn.setAttribute('title', t('theme.toggleTitle'));
}

function renderSsePill() {
  const ind = $('#sse-status');
  if (!ind) return;
  ind.classList.toggle('off', state.sseState === 'reconnecting');
  const key =
    state.sseState === 'online'
      ? 'sse.online'
      : state.sseState === 'reconnecting'
        ? 'sse.reconnecting'
        : 'sse.connecting';
  const span = ind.querySelector('span:last-child');
  if (span) span.textContent = t(key);
}

function initTheme() {
  const saved = localStorage.getItem('miumiu_theme') || 'light';
  document.documentElement.dataset.theme = saved;
  renderThemeButton();
}

$('#btn-theme-toggle')?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('miumiu_theme', next);
  renderThemeButton();
});

function rerenderAllForLanguage() {
  applyStaticI18n();
  renderThemeButton();
  renderSsePill();
  updateApprovalBadge();
  renderInterventionBanner();
  renderNoticePill();
  renderHomeWorkbench();
  renderSidebarLists();
  renderMembers();
  renderProxies();
  renderPrefillsAndPresets();
  renderClashPanel();
  renderApprovals();
  if (state.view === 'batch') renderBatchDetail();
  if (state.view === 'chat') renderChatMessages();
  if (state.settings) renderSettingsContent();
  if (!$('#modal-focus-queue')?.classList.contains('hidden')) renderFocusQueue();
  if (!$('#modal-revive')?.classList.contains('hidden') && state.reviveInfo) renderReviveModal();
}

$('#btn-lang-toggle')?.addEventListener('click', () => {
  const next = getLang() === 'en' ? 'zh' : 'en';
  setLang(next);
  rerenderAllForLanguage();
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
    renderApprovals();
    const age = state.approvalsScannedAt ? Date.now() - state.approvalsScannedAt : Infinity;
    if (age > 45_000) {
      refreshApprovals({ force: false, silent: true }).catch(() => {});
    }
  }
  renderInterventionBanner();
  renderSidebarLists();
}

async function openBatch(batchId) {
  if (!batchId) return;
  state.activeBatchId = batchId;
  switchView('batch');
  await loadBatchDetail(batchId, { resetSelection: true });
  ensureLiveBatchWatch();
  refreshOverview().catch(() => {});
}

$$('.side-link').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
$('#btn-new-dispatch').addEventListener('click', () => {
  state.activeBatchId = null;
  switchView('home');
  $('#home-prompt').focus();
});

$$('#settings-subtabs .subtab-btn').forEach((btn) =>
  btn.addEventListener('click', () => {
    const tab = btn.dataset.subtab;
    $$('#settings-subtabs .subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    $$('.subtab-pane').forEach((p) => p.classList.toggle('active', p.id === `subtab-${tab}`));
    if (tab === 'mcp') loadSettings().catch(() => {});
  })
);

document.addEventListener('click', (e) => {
  const pop = $('#member-popover');
  if (!pop || pop.classList.contains('hidden')) return;
  if (!e.target.closest('.popover-anchor')) pop.classList.add('hidden');
});

// ---- 0-Account Sandbox Demo & 1-Click Browser Session Auto-Detect ----

async function runSandboxDemo({ preset = state.selectedDemoPreset || 'saas_audit', prompt = '' } = {}) {
  if (state.demoRunning) return;
  const scenario = DEMO_SCENARIOS.find((s) => s.id === preset) || DEMO_SCENARIOS[0];
  state.selectedDemoPreset = scenario.id;
  const lang = getLang();
  const typedPrompt = String(prompt || $('#home-prompt')?.value || '').trim();
  const effectivePrompt = typedPrompt || scenario.prompt[lang] || scenario.prompt.en;

  state.demoRunning = true;
  renderHomeWorkbench();
  try {
    const res = await api('POST', '/api/demo/run', {
      prompt: effectivePrompt,
      preset: scenario.id,
      lang,
    });
    const batchId = res.batch_id || res.batch?.id;
    if (!batchId) {
      throw new Error(tx('Demo endpoint did not return a batch_id', '沙盒接口未返回 batch_id'));
    }
    toast(
      tx(
        '5-Agent Captain Sandbox launched — streaming live plans, deliverables & scores…',
        '已启动 5 智能体队长实战沙盒 — 正在实时流式交付方案与评分…'
      )
    );
    await openBatch(batchId);
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    state.demoRunning = false;
    if (state.view === 'home') renderHomeWorkbench();
  }
}

async function detectLocalBrowserSession() {
  if (state.detectingLocal) return;
  state.detectingLocal = true;
  renderHomeWorkbench();
  const memBtn = $('#btn-detect-local-members');
  if (memBtn) {
    memBtn.disabled = true;
    memBtn.textContent = t('demo.detecting');
  }
  try {
    const res = await api('POST', '/api/accounts/detect-local', { lang: getLang() });
    const importedCount = Number(
      res.imported ?? (res.account ? 1 : Array.isArray(res.accounts) ? res.accounts.length : 0)
    );
    if (importedCount > 0) {
      toast(
        tx(
          `Detected and synced ${importedCount} local muse.ai browser session!`,
          `已从本机浏览器自动检测并同步 ${importedCount} 个 muse.ai 会话！`
        )
      );
      await refreshOverview();
    } else {
      toast(
        res.message ||
          tx(
            'No active muse.ai session detected in local browsers — sign in at muse.ai first or click "+ Add Agent".',
            '未在本机浏览器检测到已登录的 muse.ai 会话，请先在浏览器登录 muse.ai 或点击「+ 新增智能体」。'
          ),
        'err'
      );
    }
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    state.detectingLocal = false;
    if (memBtn) {
      memBtn.disabled = false;
      memBtn.textContent = t('members.detectLocal');
    }
    renderHomeWorkbench();
  }
}

// ---- Live Batch Watch (Smooth Streaming Backup Alongside SSE) ----

let liveWatchTimer = null;
let liveWatchInFlight = false;

function isBatchStillActive(b) {
  if (!b) return false;
  if (b.status === 'running' || b.status === 'queued') return true;
  const phase = b.captain_state?.phase;
  return Boolean(phase && ['planning', 'executing', 'reviewing', 'synthesizing'].includes(phase));
}

function ensureLiveBatchWatch() {
  if (liveWatchTimer) return;
  liveWatchTimer = setInterval(async () => {
    if (state.view !== 'batch' || !state.activeBatchId) {
      clearInterval(liveWatchTimer);
      liveWatchTimer = null;
      return;
    }
    if (!isBatchStillActive(state.activeBatch)) {
      clearInterval(liveWatchTimer);
      liveWatchTimer = null;
      return;
    }
    if (liveWatchInFlight) return;
    liveWatchInFlight = true;
    try {
      await loadBatchDetail(state.activeBatchId);
    } catch {} finally {
      liveWatchInFlight = false;
    }
  }, 1100);
}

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
  if (Array.isArray(data.approvals)) state.approvals = data.approvals;
  if (data.approvals_scanned_at) state.approvalsScannedAt = data.approvals_scanned_at;
  if (Array.isArray(data.pending_inputs)) state.pendingInputs = data.pending_inputs;
  updateApprovalBadge();

  const activeAccounts = getEnabledAccounts();
  const reserveAccounts = state.accounts.filter((a) => isReserveAccount(a));
  $('#nav-acc-count').textContent = reserveAccounts.length
    ? `${activeAccounts.length}+${reserveAccounts.length}`
    : activeAccounts.length;

  const usable = getReadyAccounts();
  const activeIds = new Set(usable.map((a) => a.id));
  if (state.selectedMembers.size === 0 && usable.length > 0) {
    const squadOnly = usable.filter((a) => !isPrimaryGroup(a.group_name));
    (squadOnly.length > 0 ? squadOnly : usable).forEach((a) => state.selectedMembers.add(a.id));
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
    if (isBatchStillActive(batch)) ensureLiveBatchWatch();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function updateApprovalsSyncMeta() {
  const el = $('#approvals-sync-meta');
  if (!el) return;
  if (state.approvalsScanning) {
    el.innerHTML = `<span style="color:var(--accent);font-weight:500;display:inline-flex;align-items:center;gap:6px">${icon('refresh', 'ic-xs ic-spin')}<span>${esc(tx('Scanning all active sessions in parallel (you can act on listed items immediately)…', '后台全员并行同步中（当前列表可立即操作，无需等待）…'))}</span></span>`;
    return;
  }
  if (state.approvalsScannedAt > 0) {
    const secAgo = Math.max(0, Math.round((Date.now() - state.approvalsScannedAt) / 1000));
    const agoTxt =
      secAgo < 5
        ? tx('just now', '刚刚')
        : secAgo < 60
          ? tx(`${secAgo}s ago`, `${secAgo} 秒前`)
          : tx(`${Math.floor(secAgo / 60)}m ago`, `${Math.floor(secAgo / 60)} 分钟前`);
    const durTxt = state.approvalsDurationMs
      ? tx(` · ${(state.approvalsDurationMs / 1000).toFixed(1)}s`, ` · 耗时 ${(state.approvalsDurationMs / 1000).toFixed(1)}s`)
      : '';
    el.textContent = tx(
      `Last squad sync: ${agoTxt}${durTxt} (instant cached view · live SSE updates enabled)`,
      `上次全员同步：${agoTxt}${durTxt}（切换本页秒开命中缓存，有新审批实时推送）`
    );
    return;
  }
  el.textContent = t('approvals.subtitle');
}

async function refreshApprovals({ force = false, silent = false } = {}) {
  const btn = $('#btn-approvals-refresh');
  state.approvalsScanning = true;
  updateApprovalsSyncMeta();
  if (btn && !silent) {
    btn.disabled = true;
    btn.textContent = tx('Scanning…', '并行重扫中…');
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
      toast(
        tx(
          `Parallel scan finished (${sec}s): ${state.approvals.length} approval(s) · ${state.pendingInputs.length} Secure Input Card(s)`,
          `全员并行扫描完成（${sec}s）：${state.approvals.length} 条审批 · ${state.pendingInputs.length} 张安全输入卡`
        )
      );
    }
  } catch (err) {
    if (!silent) toast(tx(`Failed to scan review queue: ${err.message}`, `拉取待审队列失败：${err.message}`), 'err');
  } finally {
    state.approvalsScanning = false;
    updateApprovalsSyncMeta();
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${icon('refresh', 'ic-xs')}<span>${esc(t('approvals.rescan'))}</span>`;
    }
  }
}

function updateApprovalBadge() {
  const b = $('#nav-approval-count');
  const n = state.approvals.length + state.pendingInputs.length;
  if (b) {
    b.textContent = n;
    b.classList.toggle('hidden', n === 0);
  }
  const baseTitle = t('doc.title');
  document.title = n > 0 ? `(${n}) ${baseTitle}` : baseTitle;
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
  if (apN > 0) segs.push(tx(`${apN} VM approval(s)`, `${apN} 条云端操作审批`));
  if (inN > 0) segs.push(tx(`${inN} Secure Input Card(s)`, `${inN} 张安全输入卡`));
  el.classList.remove('hidden');
  el.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:7px">${icon('bell', 'ic-accent')}<strong>${esc(tx('Human Review Needed:', '待人工审阅：'))}</strong><span>${esc(segs.join(' · '))}</span></span>
    <button type="button" class="btn-warm-primary btn-sm" id="btn-banner-goto-approvals"><span>${esc(tx('Review Now', '立即处理'))}</span>${icon('arrowRight', 'ic-xs')}</button>
  `;
  $('#btn-banner-goto-approvals')?.addEventListener('click', () => switchView('approvals'));
}

function renderSecuritySnippets(reveal = false) {
  const s = state.settings;
  if (!s) return;
  const maskedHint = tx(
    'mh_•••••••••••••••••••••••• (click "Show" or "Copy")',
    'mh_••••••••••••••••••••••••（点「显示」或直接点「复制」）'
  );
  const displayTok = reveal ? s.api_token : maskedHint;
  const maskedMcp = JSON.parse(JSON.stringify(s.mcp_config));
  if (!reveal && maskedMcp?.mcpServers?.musehub?.env) {
    maskedMcp.mcpServers.musehub.env.MUSEHUB_TOKEN = '<MUSEHUB_TOKEN_MASKED>';
  }
  $('#sec-mcp-config').textContent = JSON.stringify(maskedMcp, null, 2);
  const samplePrompt = tx('Analyze module: {{item}}', '分析模块：{{item}}');
  const sampleItems = tx('["Auth Service","Billing API"]', '["认证服务","计费网关"]');
  $('#sec-curl-example').textContent =
`curl -X POST ${s.server_url}/api/batches \\
  -H "Authorization: Bearer ${displayTok}" \\
  -H "Content-Type: application/json" \\
  -d '{"mode":"shard","prompt_template":"${samplePrompt}","items":${sampleItems},"wait":true}'`;
}

function renderSettingsContent() {
  const s = state.settings;
  if (!s) return;
  $('#sec-api-token').value = s.api_token || '';
  $('#sec-api-token').type = state.tokenRevealed ? 'text' : 'password';
  $('#btn-toggle-token').textContent = state.tokenRevealed ? t('sec.hide') : t('sec.show');
  renderSecuritySnippets(state.tokenRevealed);

  if (getLang() === 'en') {
    $('#security-audit-list').innerHTML = `
      <li><strong>Loopback Binding</strong>: Listens strictly on <code>127.0.0.1</code> with Host/Origin &amp; HMAC CSRF protection.</li>
      <li><strong>Vault Encryption</strong>: Session cookies &amp; proxy secrets encrypted with <code>AES-256-GCM</code> (master key in <code>${esc(s.vault_key_source)}</code>).</li>
      <li><strong>Process Isolation</strong>: Dedicated OS Python worker + isolated Chrome <code>user-data-dir</code> + remote proxy DNS &amp; WebRTC leak guard per agent.</li>
      <li><strong>Fail-Closed Routing</strong>: Agents bound to an isolated proxy never fall back to direct IP if an upstream endpoint drops.</li>
      <li><strong>Zero Black-Box</strong>: <strong>0 runtime npm dependencies</strong>, zero telemetry, 100% auditable local source.</li>
      <li><strong>Data Directory</strong>: <code>${esc(s.data_dir)}</code></li>
    `;
  } else {
    $('#security-audit-list').innerHTML = `
      <li><strong>监听边界</strong>：仅监听本机 <code>127.0.0.1</code>，内置 Host/Origin 与 HMAC CSRF 双重校验。</li>
      <li><strong>凭据加密</strong>：会话凭证与路由密钥采用 <code>AES-256-GCM</code> 加密，主密钥托管于 <code>${esc(s.vault_key_source)}</code>。</li>
      <li><strong>进程级隔离</strong>：每位智能体独立 Python 子进程 + 独立 Chrome <code>user-data-dir</code> + 远端 DNS 解析与 WebRTC 隔离。</li>
      <li><strong>Fail-Closed 路由</strong>：绑定独立路由后若节点断线立即阻断，绝不静默回退本机直连。</li>
      <li><strong>零黑盒依赖</strong>：前后端 <strong>0 第三方 npm 依赖</strong>，无遥测、无闭源模块、全源码可审计。</li>
      <li><strong>本机数据目录</strong>：<code>${esc(s.data_dir)}</code></li>
    `;
  }
}

async function loadSettings() {
  const s = await api('GET', '/api/settings');
  state.settings = s;
  state.tokenRevealed = false;
  renderSettingsContent();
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
    <span>${esc(tx('Routing Advisory: ', '路由提醒：'))}${warnings.map((w) => esc(localizeConflictMessage(w.message))).join(' · ')}</span>
    <span style="display:flex;gap:8px;align-items:center">
      <button class="text-btn" id="btn-notice-go">${esc(tx('Configure Routing', '配置独立路由'))}</button>
      <button class="icon-close" id="btn-notice-close" title="${esc(t('modal.close'))}">${icon('x', 'ic-xs')}</button>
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
  if (chosen.length === 0) return tx('No Agent Selected', '未选智能体');
  if (chosen.length === ready.length) return tx(`All Agents (${chosen.length})`, `全部智能体 (${chosen.length})`);
  const groups = [...new Set(chosen.map((a) => a.group_name))];
  if (groups.length === 1) {
    const groupTotal = ready.filter((a) => a.group_name === groups[0]).length;
    if (chosen.length === groupTotal) return `${localizeGroupName(groups[0])} (${chosen.length})`;
  }
  if (chosen.length <= 2) return chosen.map((a) => a.name).join(' · ');
  return tx(`${chosen.length} Selected`, `已选 ${chosen.length} 位`);
}

function renderSandboxDemoCard(showBanner) {
  const card = $('#home-sandbox-card');
  if (!card) return;
  if (!showBanner) {
    card.classList.add('hidden');
    card.innerHTML = '';
    return;
  }
  const lang = getLang();
  card.classList.remove('hidden');
  card.innerHTML = `
    <div class="sandbox-demo-top">
      <div style="flex:1;min-width:240px">
        <span class="sandbox-badge">${icon('zap', 'ic-xs')}<span>${esc(t('demo.badge'))}</span></span>
        <h2 class="sandbox-title">${esc(t('demo.title'))}</h2>
        <p class="sandbox-desc">${esc(t('demo.desc'))}</p>
      </div>
    </div>

    <div class="sandbox-cta-row">
      <button type="button" class="btn-demo-hero" id="btn-run-sandbox-demo" ${state.demoRunning ? 'disabled' : ''}>
        <span>${esc(state.demoRunning ? t('demo.ctaRunning') : t('demo.cta'))}</span>
      </button>
    </div>

    <div class="demo-scenarios-wrap">
      <span class="demo-scenarios-label">${esc(t('demo.scenariosLabel'))}</span>
      ${DEMO_SCENARIOS.map((sc) => {
        const isAct = state.selectedDemoPreset === sc.id ? 'active' : '';
        return `<button type="button" class="demo-scenario-chip ${isAct}" data-demo-scenario="${esc(sc.id)}" ${state.demoRunning ? 'disabled' : ''}>
          ${icon(sc.icon, 'ic-xs')}
          <span>${esc(sc.label[lang] || sc.label.en)}</span>
        </button>`;
      }).join('')}
    </div>

    <div class="sandbox-onboard-bar">
      <span class="muted small">${esc(tx('Have a Meta Muse account? Connect in 1 click:', '已有 Meta Muse 账号？一键连接开始实战：'))}</span>
      <div class="btn-group">
        <button type="button" class="btn-warm btn-sm" id="btn-sandbox-detect-local" ${state.detectingLocal ? 'disabled' : ''}>
          ${esc(state.detectingLocal ? t('demo.detecting') : t('demo.detectBtn'))}
        </button>
        <button type="button" class="btn-warm-ghost btn-sm" id="btn-sandbox-add-agent">
          ${esc(t('demo.addAgentBtn'))}
        </button>
      </div>
    </div>
  `;

  $('#btn-run-sandbox-demo')?.addEventListener('click', () =>
    runSandboxDemo({ preset: state.selectedDemoPreset })
  );
  card.querySelectorAll('[data-demo-scenario]').forEach((chip) =>
    chip.addEventListener('click', () => {
      const id = chip.dataset.demoScenario;
      const sc = DEMO_SCENARIOS.find((x) => x.id === id) || DEMO_SCENARIOS[0];
      state.selectedDemoPreset = sc.id;
      runSandboxDemo({ preset: sc.id, prompt: sc.prompt[getLang()] || sc.prompt.en });
    })
  );
  $('#btn-sandbox-detect-local')?.addEventListener('click', () => detectLocalBrowserSession());
  $('#btn-sandbox-add-agent')?.addEventListener('click', () => openAccountModal(null));
}

function renderHomeWorkbench() {
  const enabledAccounts = getEnabledAccounts();
  const ready = getReadyAccounts();
  const flaggedCount = enabledAccounts.filter((a) => isFlaggedAccount(a)).length;
  const reserveCount = state.accounts.filter((a) => isReserveAccount(a)).length;
  $('#hero-greeting').textContent = t('brand.hero');

  const quotas = ready.map((a) => a.quota?.remaining_percent).filter((n) => typeof n === 'number');
  const totalCap = formatTotalCapacity(ready);
  const capPart = totalCap ? tx(` · ${totalCap} tokens available`, ` · 可用容量 ${totalCap} Token`) : '';
  const avgQ = quotas.length
    ? tx(
        ` · Avg weekly quota ${Math.round(quotas.reduce((s, x) => s + x, 0) / quotas.length)}%`,
        ` · 平均周配额 ${Math.round(quotas.reduce((s, x) => s + x, 0) / quotas.length)}%`
      )
    : '';
  const flaggedPart = flaggedCount
    ? tx(` · ${flaggedCount} awaiting recovery`, ` · ${flaggedCount} 位待恢复会话`)
    : '';
  const reservePart = reserveCount
    ? tx(` · ${reserveCount} on standby`, ` · 预备编队 ${reserveCount} 位`)
    : '';
  const groupCounts = [...new Set(ready.map((a) => a.group_name))]
    .map((g) => `${localizeGroupName(g)} ${ready.filter((a) => a.group_name === g).length}`)
    .join(' / ');

  $('#hero-subtitle').textContent =
    ready.length > 0
      ? tx(
          `${ready.length} agent${ready.length === 1 ? '' : 's'} ready (${groupCounts})${capPart}${avgQ}${flaggedPart}${reservePart}`,
          `就绪可派 ${ready.length} 位（${groupCounts}）${capPart}${avgQ}${flaggedPart}${reservePart}`
        )
      : tx(
          'Run the live 5-agent Captain demo below with zero accounts, or auto-detect your local browser session',
          '无需账号即可在下方一键体验 5 智能体队长实战，或自动检测本机浏览器已登录会话'
        );

  // Show Instant Sandbox Demo Banner whenever 0 enabled accounts or 0 ready accounts exist
  renderSandboxDemoCard(enabledAccounts.length === 0 || ready.length === 0);

  $('#member-trigger-label').textContent = summarizeSelection(ready);

  // Update Shard item counter label cleanly
  const shardCountNum = ($('#home-shard-items')?.value || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean).length;
  if ($('#home-shard-count')) {
    $('#home-shard-count').textContent = tx(`${shardCountNum} items`, `${shardCountNum} 条`);
  }

  // Render popover content
  const groups = [...new Set(ready.map((a) => a.group_name).filter(Boolean))];
  const quickEl = $('#pop-group-actions');
  quickEl.innerHTML =
    groups
      .map((g) => {
        const cnt = ready.filter((a) => a.group_name === g).length;
        const gLoc = localizeGroupName(g);
        return `<button type="button" class="group-pill" data-pop-group="${esc(g)}">${esc(tx(`Only ${gLoc} (${cnt})`, `只选${gLoc} (${cnt})`))}</button>`;
      })
      .join('') +
    `<button type="button" class="group-pill" data-pop-high="1">${esc(tx('Quota >30%', '配额 >30%'))}</button>` +
    `<button type="button" class="group-pill" data-pop-all="all">${esc(tx('Select All', '全选'))}</button>` +
    `<button type="button" class="group-pill" data-pop-all="none">${esc(tx('Clear', '清空'))}</button>`;

  const gridEl = $('#pop-member-grid');
  gridEl.innerHTML =
    ready.length === 0
      ? `<div class="muted small" style="grid-column:1/-1;padding:8px 2px">${esc(tx('No signed-in agents yet — use Auto-Detect or + Add Agent.', '暂无已登录智能体，可点击自动检测或新增智能体。'))}</div>`
      : ready
          .map((a) => {
            const sel = state.selectedMembers.has(a.id) ? 'selected' : '';
            const q = a.quota?.remaining_percent;
            const cap = parseTokenCapacity(a);
            const rightTxt = cap
              ? `${cap.label}${typeof q === 'number' ? ` · ${q}%` : ''}`
              : typeof q === 'number'
                ? `${q}%`
                : shortRegion(a);
            return `
              <button type="button" class="pop-chip ${sel}" data-pop-member="${esc(a.id)}" title="${esc(a.name)} · ${esc(localizeGroupName(a.group_name))} · ${esc(shortRegion(a))}">
                <span class="pop-chip-name"><span class="side-dot online"></span>${esc(a.name)}</span>
                <span class="pop-chip-q">${esc(rightTxt)}</span>
              </button>
            `;
          })
          .join('');

  // Render Captain Mode selector & 1-Account Multi-Role Squad hint
  const capSel = $('#home-captain-select');
  if (capSel) {
    if (ready.length > 0) {
      if (!state.captainAccountId || !ready.some((a) => a.id === state.captainAccountId)) {
        const defCap = ready.find((a) => isPrimaryGroup(a.group_name)) || ready[0];
        state.captainAccountId = defCap?.id || null;
      }
      capSel.innerHTML = ready
        .map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(localizeGroupName(a.group_name))})</option>`)
        .join('');
      if (state.captainAccountId) capSel.value = state.captainAccountId;
    } else {
      capSel.innerHTML = `<option value="">${esc(tx('Sandbox Demo Captain', '沙盒演示队长'))}</option>`;
    }
  }
  $('#home-captain-bar')?.classList.toggle('hidden', state.dispatchMode !== 'captain');

  const isCaptain = state.dispatchMode === 'captain';
  const isSingleAccountCaptain = isCaptain && ready.length === 1;
  const capHintEl = $('#home-captain-hint');
  if (capHintEl) {
    if (isSingleAccountCaptain) {
      capHintEl.innerHTML = `<span class="captain-single-pill">${icon('checkCircle', 'ic-xs')}<span>${esc(t('captain.singleHint'))}</span></span>`;
    } else {
      capHintEl.textContent = t('captain.hint');
    }
  }

  renderAttachBar($('#home-attach-bar'), state.homeAttachments, 'data-rm-att');

  // Render real-time Pre-Flight Guard bar + subtle anytime "⚡ Live 5-Agent Sandbox Demo" pill
  const preBar = $('#home-preflight-bar');
  if (preBar) {
    const capAcc = isCaptain ? ready.find((a) => a.id === state.captainAccountId) : null;
    const chosen = isSingleAccountCaptain
      ? ready
      : ready.filter((a) => state.selectedMembers.has(a.id) && (!isCaptain || a.id !== state.captainAccountId));
    const hasMain = !isSingleAccountCaptain && chosen.some((a) => isPrimaryGroup(a.group_name));
    const hasBatch = !isSingleAccountCaptain && chosen.some((a) => !isPrimaryGroup(a.group_name));

    const flags = [];
    if ($('#home-opt-isolated')?.checked) flags.push(tx('Isolated thread', '独立旁聊'));
    const maxConc = Number($('#home-opt-max-conc')?.value || 0);
    if (maxConc > 0 && chosen.length > maxConc) flags.push(tx(`Max ${maxConc}`, `限并发 ${maxConc}`));
    const stagOn = $('#home-opt-stagger')?.checked;
    const stagSec = Number($('#home-opt-stagger-sec')?.value || 3);
    if (stagOn && stagSec > 0 && chosen.length >= 2) flags.push(tx(`Staggered ${stagSec}s`, `错峰 ${stagSec}s`));
    if (state.homeMediaMode) flags.push(tx('Wait for media', '等待成片'));
    if (isCaptain) {
      flags.push(tx(`Review ${state.captainMaxRounds}r`, `巡检 ${state.captainMaxRounds} 轮`));
      if (state.captainConfirmPlan) flags.push(tx('Confirm plan', '先审计划'));
    } else if (state.homeAntiQuestion) {
      flags.push(tx('Direct output', '免反问直出'));
    }
    if (state.homeAttachments.length) {
      flags.push(tx(`${state.homeAttachments.length} file(s)`, `附 ${state.homeAttachments.length} 文件`));
    }

    let leftSummaryHtml = '';
    if (isSingleAccountCaptain) {
      leftSummaryHtml = `
        <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${icon('shieldCheck', 'ic-xs ic-ok')}
          <span>${esc(tx(`Ready: "${ready[0].name}" · 3-Role Captain Squad`, `就绪：「${ready[0].name}」· 单号 3 角色评审团`))}${flags.length ? ` · ${esc(flags.join(' · '))}` : ''}</span>
        </span>
      `;
    } else if (ready.length === 0) {
      leftSummaryHtml = `
        <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${icon('spark', 'ic-xs ic-accent')}
          <span>${esc(tx('0 active accounts connected — launch the 5-Agent Sandbox Demo anytime:', '当前未连接账号 — 可随时一键启动 5 智能体实时沙盒演示：'))}</span>
        </span>
      `;
    } else {
      const modeVerb = isCaptain
        ? tx(`Captain "${capAcc?.name || 'Lead'}" →`, `由队长「${capAcc?.name || '队长'}」带队 →`)
        : state.dispatchMode === 'broadcast'
          ? tx('Parallel dispatch to', '并发派发给')
          : state.dispatchMode === 'shard'
            ? tx('Sharded dispatch across', '分片并发给')
            : tx('Best-quota pick from', '自动挑高额自');
      const unitTxt = isCaptain
        ? tx('squad agent(s)', '位执行队员')
        : tx(`agent(s) (${summarizeSelection(ready)})`, `位（${summarizeSelection(ready)}）`);
      leftSummaryHtml = `
        <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${icon('shieldCheck', 'ic-xs ic-accent')}
          <span>${esc(modeVerb)} <strong class="tnum" style="color:var(--ink)">${chosen.length}</strong> ${esc(unitTxt)}${flags.length ? ` · ${esc(flags.join(' · '))}` : ''}</span>
        </span>
      `;
    }

    preBar.innerHTML = `
      ${leftSummaryHtml}
      <span style="display:inline-flex;align-items:center;gap:7px;flex-wrap:wrap;margin-left:auto">
        ${
          hasMain && hasBatch
            ? `<span class="preflight-warn">${icon('alertTriangle', 'ic-xs')}<span>${esc(tx('Includes Primary', '含主力号'))}</span><button type="button" class="text-btn" id="btn-drop-main-preflight" style="color:var(--warn);text-decoration:underline">${esc(tx('Exclude', '剔除主力'))}</button></span>`
            : ''
        }
        <button type="button" class="composer-demo-pill" id="btn-composer-sandbox-demo" title="${esc(t('demo.composerBtnTitle'))}" ${state.demoRunning ? 'disabled' : ''}>
          <span>${esc(state.demoRunning ? t('demo.ctaRunning') : t('demo.composerBtn'))}</span>
        </button>
      </span>
    `;

    $('#btn-drop-main-preflight')?.addEventListener('click', () => {
      for (const a of ready) {
        if (isPrimaryGroup(a.group_name)) state.selectedMembers.delete(a.id);
      }
      renderHomeWorkbench();
      toast(tx('Excluded Primary group from current selection', '已从本次执行编队中剔除主力组'));
    });

    $('#btn-composer-sandbox-demo')?.addEventListener('click', () =>
      runSandboxDemo({ preset: state.selectedDemoPreset })
    );
  }

  // Render localized Dispatch Prompt Presets
  const startersEl = $('#home-starters');
  if (startersEl) {
    const disPresets = state.promptPresets.filter((p) => p.kind === 'dispatch').map(localizePreset);
    startersEl.innerHTML =
      disPresets
        .map(
          (p) =>
            `<button type="button" class="starter-chip" data-preset-id="${esc(p.id)}">${icon(presetIconName(p.title), 'ic-xs ic-accent')}<span>${esc(stripLeadingEmoji(p.title))}</span></button>`
        )
        .join('') +
      `<button type="button" class="starter-chip" data-save-current-preset="1" style="border-style:dashed">${icon('plus', 'ic-xs')}<span>${esc(t('starters.saveCurrent'))}</span></button>`;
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
      toast(tx('Maximum 8 files per dispatch', '单次最多附加 8 个文件'), 'err');
      break;
    }
    if (totalBytes + f.size > 42 * 1024 * 1024) {
      toast(tx(`Total size exceeds 42 MB, skipped: ${f.name}`, `文件总大小超过 42 MB，已跳过：${f.name}`), 'err');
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
        `<span class="attach-chip">${fileIconFor(f.filename, f.mime)} <span>${esc(f.filename)}</span>${f.bytes ? ` <span class="muted">(${formatFileSize(f.bytes)})</span>` : ''} <button type="button" ${attrName}="${i}" title="${esc(tx('Remove', '移除'))}">${icon('x', 'ic-xs')}</button></span>`
    )
    .join('');
}

function renderSidebarLists() {
  const qEl = $('#side-quick-members');
  const activeOnly = getEnabledAccounts();
  if (activeOnly.length === 0) {
    qEl.innerHTML = `<div class="muted small" style="padding:4px 10px">${esc(t('side.noAgents'))}</div>`;
  } else {
    qEl.innerHTML = activeOnly
      .map((a) => {
        const dotCls =
          a.status === 'online' || a.status === 'idle'
            ? 'online'
            : a.status === 'busy'
              ? 'busy'
              : a.has_cookie
                ? 'err'
                : '';
        const act = state.view === 'chat' && state.chatAccountId === a.id ? 'active' : '';
        const q = a.quota?.remaining_percent;
        const cap = parseTokenCapacity(a);
        const meta = cap
          ? `${cap.label}${typeof q === 'number' ? ` · ${q}%` : ''}`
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
    bEl.innerHTML = `<div class="muted small" style="padding:4px 10px">${esc(t('side.noBatches'))}</div>`;
  } else {
    bEl.innerHTML = state.batches
      .slice(0, 20)
      .map((b) => {
        const act = state.view === 'batch' && state.activeBatchId === b.id ? 'active' : '';
        const dotCls =
          b.status === 'completed'
            ? 'online'
            : b.status === 'running' || b.status === 'queued'
              ? 'busy'
              : 'err';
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
  /(请确认|只问你这一次|只确认这一次|选完|你选|选一个|点下面|请告诉我|先停在这里|下一步你想|请明确告诉我|你确认一下|需要你补|差你补|安全输入卡|安全输入框|选项里选|please confirm|which option would you prefer|before I proceed)/i;

function classifyTask(tItem) {
  if (tItem.status === 'running' || tItem.status === 'queued') {
    return {
      key: 'running',
      label: tItem.status === 'queued' ? tx('Queued', '排队中') : tx('Running', '执行中'),
      ico: tItem.status === 'queued' ? 'clock' : 'activity',
      cls: 'st-running',
    };
  }
  if (tItem.status === 'failed' || tItem.status === 'cancelled') {
    return {
      key: 'failed',
      label: tItem.status === 'cancelled' ? tx('Stopped', '已中止') : tx('Failed', '失败'),
      ico: tItem.status === 'cancelled' ? 'stopCircle' : 'xCircle',
      cls: 'st-failed',
    };
  }
  if (Array.isArray(tItem.choices) && tItem.choices.length > 0) {
    return { key: 'waiting', label: tx('Awaiting Choice', '待拍板 · 有选项'), ico: 'clock', cls: 'st-waiting' };
  }
  if (tItem.has_secure_input) {
    return { key: 'waiting', label: tx('Secure Input', '需安全输入'), ico: 'lock', cls: 'st-waiting' };
  }
  const reply = String(tItem.reply_text || '').trim();
  const tail = reply.slice(-180);
  if (/[？?]\s*$/.test(tail) || WAITING_DECISION_RE.test(reply)) {
    return { key: 'waiting', label: tx('Awaiting Input', '待拍板'), ico: 'clock', cls: 'st-waiting' };
  }
  return { key: 'done', label: tx('Delivered', '已交付'), ico: 'checkCircle', cls: 'st-completed' };
}

function getTaskTurns(tItem) {
  if (Array.isArray(tItem.turns) && tItem.turns.length > 0) return tItem.turns;
  const turns = [];
  if (tItem.prompt) turns.push({ role: 'user', text: tItem.prompt });
  if (tItem.reply_text || (tItem.choices && tItem.choices.length)) {
    turns.push({ role: 'assistant', text: tItem.reply_text || '', choices: tItem.choices || [], media: tItem.media || [] });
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
  const waitingCount = tasks.filter((x) => classifyTask(x).key === 'waiting').length;
  const selCount = state.selectedBatchTasks.size;
  const statusEl = $('#batch-dock-status');
  if (selCount > 0) {
    const names = tasks
      .filter((x) => state.selectedBatchTasks.has(x.id))
      .map((x) => x.account_name)
      .slice(0, 6)
      .join(', ');
    statusEl.innerHTML = tx(
      `Selected <strong class="tnum" style="color:var(--accent)">${selCount}</strong> agent(s) (${esc(names)}${selCount > 6 ? '…' : ''}) · unified follow-up keeps each thread’s context`,
      `已勾选 <strong class="tnum" style="color:var(--accent)">${selCount}</strong> 位智能体（${esc(names)}${selCount > 6 ? ' 等' : ''}）· 统一追问将保留各自上下文`
    );
  } else {
    statusEl.textContent =
      waitingCount > 0
        ? tx(
            `${waitingCount} agent(s) awaiting your decision — click "Select Awaiting Input" to reply in one batch`,
            `当前有 ${waitingCount} 位智能体正在待你拍板——点右侧「勾选全部待拍板」即可一句统一回话`
          )
        : t('batch.dockHint');
  }
  const waitBtn = $('#btn-dock-pick-waiting');
  if (waitBtn) {
    waitBtn.innerHTML = `${icon('clock', 'ic-xs')}<span>${esc(t('batch.pickWaiting'))} (${waitingCount})</span>`;
  }
  const sendBtn = $('#btn-batch-reply-send');
  if (sendBtn) {
    const lbl = selCount > 0 ? `${t('batch.sendReply')} (${selCount})` : t('batch.sendReply');
    sendBtn.innerHTML = `${icon('arrowUp', 'ic-xs')}<span>${esc(lbl)}</span>`;
  }
  renderAttachBar($('#batch-reply-attach-bar'), state.batchReplyAttachments, 'data-rm-batch-att');

  const qrEl = $('#batch-quick-replies');
  if (qrEl) {
    const fPresets = state.promptPresets.filter((p) => p.kind === 'followup').map(localizePreset);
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
  return state.approvals.filter((ap) => taskList.some((x) => approvalBelongsToTask(ap, x)));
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
    root.innerHTML = `<div class="empty-soft">${esc(tx('Select a dispatch from the sidebar, or click "+ New Dispatch".', '在左侧选择一条任务记录，或点击「+ 新建派单」。'))}</div>`;
    renderBatchReplyDock();
    return;
  }

  const tasks = b.tasks || [];
  const pct = b.total_tasks > 0 ? Math.round(((b.completed_tasks + b.failed_tasks) / b.total_tasks) * 100) : 0;
  const isActive = b.status === 'running' || b.status === 'queued';
  const modeLabel =
    b.mode === 'captain'
      ? tx(
          `Captain Mode (${b.captain_state?.captain_name || 'Captain'})`,
          `队长模式（${b.captain_state?.captain_name || '队长'}）`
        )
      : b.mode === 'broadcast'
        ? tx('Parallel Dispatch', '并发派单')
        : b.mode === 'shard'
          ? tx('Sharded Dispatch', '分片并发')
          : tx('Best-Quota Pick', '挑高额空闲');

  const counts = { all: tasks.length, waiting: 0, running: 0, done: 0, failed: 0, starred: 0, unhandled: 0 };
  const batchApprovals = getBatchApprovals(tasks);
  const batchApprovalByTask = new Map();
  for (const tk of tasks) {
    const matched = batchApprovals.filter((ap) => approvalBelongsToTask(ap, tk));
    if (matched.length > 0) batchApprovalByTask.set(tk.id, matched);
  }

  const triaged = tasks.map((tk) => {
    const tr = classifyTask(tk);
    counts[tr.key] += 1;
    if (tk.starred) counts.starred += 1;
    const hasAp = (batchApprovalByTask.get(tk.id) || []).length > 0;
    const isUnhandled = hasAp || tr.key === 'waiting' || tr.key === 'failed' || (tr.key === 'done' && !tk.starred);
    if (isUnhandled) counts.unhandled += 1;
    return { task: tk, triage: tr, hasAp, isUnhandled };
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

  // Map score from captain rankings onto deliverable cards if available
  const scoreByMember = new Map();
  for (const r of b.captain_state?.rankings || []) {
    if (r?.member && (r.score !== undefined && r.score !== null)) {
      scoreByMember.set(String(r.member).toLowerCase(), r);
    }
    if (r?.task_id && (r.score !== undefined && r.score !== null)) {
      scoreByMember.set(String(r.task_id).toLowerCase(), r);
    }
  }

  const allMedia = [];
  for (const tk of tasks) {
    for (const m of tk.media || []) {
      if (m.url && !m.error) allMedia.push({ ...m, account_name: tk.account_name, task_id: tk.id });
    }
  }

  const galleryHtml =
    allMedia.length === 0
      ? `<div class="warm-card empty-soft">${esc(tx('No generated images or videos saved in this batch yet.', '当前批次暂无已下载的图片或视频成片。'))}</div>`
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
                  <a href="${src}" target="_blank" style="color:var(--accent);text-decoration:none;display:inline-flex;align-items:center;gap:4px">${icon('download', 'ic-xs')}<span>${esc(tx('Download', '下载'))}</span></a>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

  const isCompactMode = state.batchDisplayMode === 'compact';

  const emptyTasksMsg =
    b.mode === 'captain' && tasks.length === 0
      ? b.captain_state?.phase === 'awaiting_confirm'
        ? tx(
            'Captain has completed role assignment & naming rules — review the plan above and click "Approve Plan & Dispatch" to launch.',
            '队长已完成拆解与命名统筹——请核对上方分工清单，点击「批准计划并发执行」立即启动。'
          )
        : tx(
            'Captain is decomposing the mission and assigning specialist roles — agent cards will stream in automatically…',
            '队长正在拆解目标与分配专职角色，各智能体执行卡片即将自动生成并并行启动…'
          )
      : tx(
          'No agent cards match the current filter — click "All" to view the entire squad.',
          '当前筛选条件下暂无智能体卡片，点击「全部」查看全员。'
        );

  const listHtml =
    visibleTasks.length === 0
      ? `<div class="warm-card empty-soft">${esc(emptyTasksMsg)}</div>`
      : `<div class="deliverable-list ${isCompactMode ? 'compact-list' : ''}">
      ${visibleTasks
        .map(({ task: tk, triage: tr }) => {
          const liveProg = state.taskProgress.get(tk.id);
          const needsApproval = state.taskApprovalFlags.has(tk.id);
          const isRunning = tk.status === 'running' || tk.status === 'queued';
          const isSelected = state.selectedBatchTasks.has(tk.id);
          const isExpanded = !isCompactMode || state.expandedBatchTasks.has(tk.id);
          const turns = getTaskTurns(tk);
          const roundCount = turns.filter((x) => x.role === 'assistant').length;
          const rankEntry =
            scoreByMember.get(String(tk.id).toLowerCase()) ||
            scoreByMember.get(String(tk.account_name || '').toLowerCase());

          const mediaHtml = (tk.media || [])
            .map((m) => {
              const src = m.url ? `${m.url}?token=${encodeURIComponent(UI_TOKEN)}` : '';
              if (m.error) return `<div class="deliv-err">${esc(tx('Media download error: ', '附件下载失败: '))}${esc(m.error)}</div>`;
              if (m.kind === 'image' && src) return `<div class="media-item"><img src="${src}" loading="lazy" /><a href="${src}" target="_blank">${icon('download', 'ic-xs')} ${esc(m.filename)}</a></div>`;
              if (m.kind === 'video' && src) return `<div class="media-item"><video src="${src}" controls preload="metadata"></video><a href="${src}" target="_blank">${icon('download', 'ic-xs')} ${esc(m.filename)}</a></div>`;
              return src ? `<div class="media-item"><a href="${src}" target="_blank">${icon('file', 'ic-xs')} ${esc(m.filename)}</a></div>` : '';
            })
            .join('');

          const commentaryHtml =
            Array.isArray(tk.commentary) && tk.commentary.length > 0
              ? `<details class="steps-details">
                  <summary style="display:inline-flex;align-items:center;gap:6px">${icon('cpu', 'ic-xs')}<span>${esc(tx(`VM Execution Steps (${tk.commentary.length})`, `云端执行步骤 (${tk.commentary.length} 步)`))}</span></summary>
                  <ol class="steps-list">${tk.commentary.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
                </details>`
              : '';

          const multiTurnHtml =
            turns.length > 2
              ? `<div class="turn-list">
                  ${turns
                    .map((tu, idx) =>
                      tu.role === 'user'
                        ? `<div class="turn-item">
                            <div class="turn-label">${esc(idx === 0 ? tx('Initial Prompt', '初始指令') : tx('Follow-up', '你的追问 / 拍板'))}</div>
                            <div class="turn-user-box">${esc(tu.text)}</div>
                          </div>`
                        : `<div class="turn-item">
                            <div class="turn-label">${esc(tx('Agent Deliverable', '智能体回复'))} ${tu.push ? `<span class="turn-push-tag">${esc(tx('New Update', '云端新汇报'))}</span>` : ''}</div>
                            ${tu.text ? `<div class="deliv-body">${renderSafeMarkdown(tu.text)}</div>` : ''}
                          </div>`
                    )
                    .join('')}
                </div>`
              : `${tk.prompt ? `<div class="deliv-prompt">${esc(tk.prompt)}</div>` : ''}
                 ${tk.reply_text ? `<div class="deliv-body">${renderSafeMarkdown(tk.reply_text)}</div>` : ''}`;

          const inlineReplyHtml =
            state.inlineReplyTaskId === tk.id
              ? `<div class="inline-reply-row">
                  <input class="clean-input" data-inline-input="${esc(tk.id)}" placeholder="${esc(tx(`Reply directly to "${tk.account_name}" (Enter to send, Esc to cancel)…`, `直接回复「${tk.account_name}」（回车发送，Esc 取消）…`))}" />
                  <button type="button" class="btn-warm-primary btn-sm" data-inline-send="${esc(tk.id)}">${esc(tx('Send', '发送'))}</button>
                  <button type="button" class="btn-warm-ghost btn-sm" data-inline-cancel="1">${esc(t('modal.cancel'))}</button>
                </div>`
              : '';

          return `
            <article class="deliverable-card ${isCompactMode && !isExpanded ? 'compact' : ''} ${isSelected ? 'is-selected' : ''}" data-task-card="${esc(tk.id)}">
              <div class="deliv-head">
                <div class="deliv-who">
                  <input type="checkbox" class="task-chk" data-task-select="${esc(tk.id)}" ${isSelected ? 'checked' : ''} ${isRunning ? 'disabled' : ''} title="${esc(tx('Select for unified group follow-up', '勾选以批量统一回话'))}" />
                  <div class="avatar-sm" style="${avatarStyle(tk.account_name)}">${esc(initialChar(tk.account_name))}</div>
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                      <strong>${esc(tk.account_name || tk.account_id)}</strong>
                      ${roundCount > 1 ? `<span class="tag-chip token">${esc(tx(`${roundCount} turns`, `${roundCount} 轮`))}</span>` : ''}
                      ${tk.item_text && (b.mode === 'shard' || b.mode === 'captain') && tk.item_text !== tk.account_name ? `<span class="tag-chip">${esc(tk.item_text.slice(0, 42))}</span>` : ''}
                      ${rankEntry ? `<span class="tag-chip token tnum">${esc(tx(`${rankEntry.score}/100`, `${rankEntry.score}分`))}</span>` : ''}
                    </div>
                  </div>
                </div>
                <div class="btn-group">
                  ${tk.duration_ms ? `<span class="muted small tnum">${(tk.duration_ms / 1000).toFixed(1)}s</span>` : ''}
                  <button type="button" class="star-btn ${tk.starred ? 'starred' : ''}" data-task-star="${esc(tk.id)}" title="${esc(tx('Star as adopted deliverable for clean export', '标星采纳，方便后续只导出精选成果'))}">${icon(tk.starred ? 'starFilled' : 'star', 'ic-xs')}<span>${esc(tk.starred ? tx('Adopted', '已采纳') : tx('Adopt', '采纳'))}</span></button>
                  <span class="status-badge ${tr.cls}">${icon(tr.ico || 'clock', 'ic-xs')}<span>${esc(tr.label)}</span></span>
                  ${
                    isCompactMode
                      ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-toggle-expand="${esc(tk.id)}"><span>${esc(isExpanded ? tx('Collapse', '收起') : tx('Expand', '展开'))}</span>${icon(isExpanded ? 'chevronUp' : 'chevronDown', 'ic-xs')}</button>`
                      : ''
                  }
                </div>
              </div>

              ${
                needsApproval && isRunning
                  ? `<div class="deliv-approval-alert"><span style="display:inline-flex;align-items:center;gap:6px">${icon('bell', 'ic-xs')}<span>${esc(tx('This agent is waiting for your VM action approval', '该智能体正在等待你批准云电脑操作'))}</span></span><button class="btn-warm-primary btn-sm" data-goto-approvals="1">${esc(tx('Open Human Review', '去人工审阅放行'))}</button></div>`
                  : ''
              }
              ${isRunning && liveProg ? `<div class="muted small" style="display:inline-flex;align-items:center;gap:6px">${icon('clock', 'ic-xs')}<span>${esc(stripAllEmoji(liveProg))}</span></div>` : ''}

              ${
                isExpanded
                  ? `${multiTurnHtml}${commentaryHtml}${mediaHtml ? `<div class="media-strip">${mediaHtml}</div>` : ''}`
                  : tk.reply_text
                    ? `<div class="compact-preview">${esc(tk.reply_text.replace(/[#*`|]/g, ' ').replace(/\s+/g, ' ').trim())}</div>`
                    : ''
              }

              ${renderChoicesHtml(tk.id, tk.choices)}
              ${
                Array.isArray(tk.pending_inputs) && tk.pending_inputs.length > 0
                  ? tk.pending_inputs
                      .map(
                        (card, cIdx) => `
                        <div class="secure-banner">
                          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                            ${icon('lock', 'ic-accent')}
                            <strong>${esc(card.subtitle || card.title || t('modal.secTitle'))}</strong>
                            <span class="muted small">${esc(card.verification_code_label || `${card.username_label || tx('Username', '账号')} / ${card.password_label || tx('Password', '密码')}`)}</span>
                          </div>
                          <div class="btn-group">
                            <button type="button" class="btn-warm-primary btn-sm" data-batch-secure-task="${esc(tk.id)}" data-batch-secure-idx="${cIdx}">${icon('lock', 'ic-xs')}<span>${esc(tx('Fill In-Place', '原位填写'))}</span></button>
                            <button type="button" class="btn-warm-ghost btn-sm" data-task-chrome="${esc(tk.account_id)}" data-target-url="${esc(card.capture_url || '')}">${icon('globe', 'ic-xs')}<span>${esc(t('chat.openChrome'))}</span></button>
                          </div>
                        </div>`
                      )
                      .join('')
                  : ''
              }
              ${
                tk.browser_state?.site_domain || tk.browser_state?.activity_title
                  ? `<div class="muted small" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${icon('globe', 'ic-xs')}<span>${esc(tx('Cloud Browser: ', '云端浏览器：'))}${esc(tk.browser_state.activity_title || '')}${tk.browser_state.site_domain ? ` (${esc(tk.browser_state.site_domain)})` : ''}</span></div>`
                  : ''
              }
              ${tk.error_message ? `<div class="deliv-err">${esc(tk.error_code || 'ERROR')}: ${esc(stripAllEmoji(tk.error_message))}</div>` : ''}
              ${inlineReplyHtml}

              <div class="deliv-foot">
                ${
                  isRunning
                    ? `<button type="button" class="btn-warm-danger btn-sm" data-task-cancel="${esc(tk.id)}">${icon('stopCircle', 'ic-xs')}<span>${esc(tx('Stop Agent', '中止此项'))}</span></button>`
                    : `
                      ${tk.session_id ? `<button type="button" class="btn-warm btn-sm" data-task-followup="${esc(tk.id)}">${icon('message', 'ic-xs')}<span>${esc(tx('Follow Up', '单条追问'))}</span></button>` : ''}
                      ${tk.session_id && !b.demo ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-sync="${esc(tk.id)}" title="${esc(tx('Pull latest async messages & choices from cloud', '拉取该智能体后台异步新汇报与选项'))}">${icon('refresh', 'ic-xs')}<span>${esc(tx('Sync', '查新消息'))}</span></button>` : ''}
                      ${tk.has_secure_input && !(tk.pending_inputs || []).length ? `<button type="button" class="btn-warm btn-sm" data-task-chrome="${esc(tk.account_id)}" data-target-url="">${icon('lock', 'ic-xs')}<span>${esc(t('chat.openChrome'))}</span></button>` : ''}
                      ${!b.demo && !String(tk.account_id || '').startsWith('demo') ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-rerun="${esc(tk.id)}">${esc(tx('Rerun', '重跑'))}</button>` : ''}
                      ${!b.demo && !String(tk.account_id || '').startsWith('demo') ? `<button type="button" class="btn-warm-ghost btn-sm" data-task-handoff="${esc(tk.account_id)}" data-task-session="${esc(tk.session_id || '')}">${esc(tx('1:1 Chat', '进单聊接管'))}</button>` : ''}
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
    const isDemoBatch = Boolean(b.demo || cs.demo || String(b.captain_account_id || '').startsWith('demo'));

    captainPanelHtml = `
      <section class="captain-panel">
        <div class="captain-panel-head">
          <div class="captain-title-row">
            <div class="avatar-sm" style="${avatarStyle(cs.captain_name || 'M')}">${esc(initialChar(cs.captain_name || 'M'))}</div>
            <div>
              <h2 style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                ${icon('crown', 'ic-md ic-accent')}
                <span>${esc(tx(`Captain Command · ${cs.captain_name || 'Captain'}`, `队长指挥台 · ${cs.captain_name || '队长'}`))}</span>
                ${isDemoBatch ? `<span class="tag-chip token">${esc(tx('LIVE SANDBOX', '实时沙盒'))}</span>` : ''}
              </h2>
              <div class="muted small">${esc(stripAllEmoji(cs.status_message || ''))}</div>
            </div>
          </div>
          <div class="btn-group">
            ${cs.phase === 'awaiting_confirm' ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-captain-approve">${icon('check', 'ic-xs')}<span>${esc(tx(`Approve Plan & Dispatch (${planItems.length})`, `批准计划并发执行 (${planItems.length})`))}</span></button>` : ''}
            ${cs.phase === 'completed' && !isDemoBatch ? `<button type="button" class="btn-warm btn-sm" id="btn-captain-resynth">${icon('refresh', 'ic-xs')}<span>${esc(tx('Re-Synthesize', '重新汇总总报告'))}</span></button>` : ''}
            ${cs.captain_session_id && b.captain_account_id && !isDemoBatch ? `<button type="button" class="btn-warm-ghost btn-sm" data-captain-chat="${esc(b.captain_account_id)}" data-captain-session="${esc(cs.captain_session_id)}">${esc(tx('Captain Chat', '进队长单聊'))}</button>` : ''}
          </div>
        </div>

        <div class="captain-stepper">
          <div class="step-node ${stepCls(0)}">${pIdx > 0 ? icon('check', 'ic-xs') : '1.'} ${esc(tx('Plan & Naming', '拆解与命名统筹'))}</div>
          <div class="step-node ${stepCls(1)}">${pIdx > 1 ? icon('check', 'ic-xs') : '2.'} ${esc(tx('Parallel Squad Run', '编队并行执行'))}</div>
          <div class="step-node ${stepCls(2)}">${pIdx > 2 ? icon('check', 'ic-xs') : '3.'} ${esc(tx('Auto-Review', '自动巡检纠偏'))}</div>
          <div class="step-node ${stepCls(3)}">${pIdx > 3 ? icon('check', 'ic-xs') : '4.'} ${esc(tx('Scoring & Report', '评分采纳与总报告'))}</div>
        </div>

        ${
          cs.strategy || cs.naming_rule
            ? `<div class="captain-meta-box">
                ${cs.strategy ? `<div><strong>${esc(tx('Orchestration Strategy: ', '统筹策略：'))}</strong>${esc(cs.strategy)}</div>` : ''}
                ${cs.naming_rule && cs.naming_rule !== '无' && cs.naming_rule !== 'None' ? `<div><strong>${esc(tx('Naming & Collision Guard: ', '命名防撞车规范：'))}</strong>${esc(cs.naming_rule)}</div>` : ''}
              </div>`
            : ''
        }

        ${
          planItems.length > 0
            ? `<details ${cs.phase === 'awaiting_confirm' || cs.phase === 'executing' ? 'open' : ''}>
                <summary style="cursor:pointer;font-weight:600;font-size:14px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('clipboard', 'ic-xs ic-accent')}<span>${esc(tx(`Specialist Role Assignments (${planItems.length} roles)`, `队长专职分工清单 (${planItems.length} 项角色)`))}</span></summary>
                <div class="captain-plan-grid" style="margin-top:9px">
                  ${planItems
                    .map(
                      (p) => `
                      <div class="captain-plan-item">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                          <strong>${esc(p.member)}</strong>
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
                <div style="font-weight:600;font-size:13.5px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('search', 'ic-xs ic-accent')}<span>${esc(tx('Captain Auto-Review Log', '队长自动巡检日志'))}</span></div>
                ${logs
                  .map(
                    (lg) => `
                    <div class="captain-log-item">
                      <strong>${esc(tx(`Round ${lg.round}: `, `第 ${lg.round} 轮：`))}</strong>${esc(lg.note)}
                      ${
                        Array.isArray(lg.actions) && lg.actions.length > 0
                          ? `<div class="muted small" style="margin-top:4px">${lg.actions.map((a) => `${esc(tx('Follow-up', '追问'))} <strong>${esc(a.member)}</strong> (${esc(a.reason)})`).join(' · ')}</div>`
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
                  <strong style="font-size:15.5px;display:inline-flex;align-items:center;gap:6px">${icon('fileText', 'ic-accent')}<span>${esc(tx('Executive Synthesis Report', '队长验收总报告'))}</span></strong>
                  ${cs.verdict ? `<span class="status-badge st-completed">${esc(cs.verdict)}</span>` : ''}
                </div>
                <div class="captain-report-box">${renderSafeMarkdown(cs.report_markdown)}</div>
              </div>`
            : ''
        }

        ${
          ranks.length > 0
            ? `<div style="display:flex;flex-direction:column;gap:7px">
                <strong style="font-size:14px;color:var(--ink-soft);display:inline-flex;align-items:center;gap:6px">${icon('award', 'ic-xs ic-accent')}<span>${esc(tx('Captain Scorecard (Top deliverables auto-starred)', '队长评分榜（优胜成果已自动标星采纳）'))}</span></strong>
                <div class="captain-rankings">
                  ${ranks
                    .map(
                      (r) => `
                      <div class="rank-pill ${r.adopt ? 'adopted' : ''}">
                        <span style="display:inline-flex;align-items:center;gap:4px">${r.adopt ? icon('starFilled', 'ic-xs ic-accent') : ''}<strong>${esc(r.member)}</strong></span>
                        ${r.score !== null && r.score !== undefined ? `<span class="rank-score">${esc(tx(`${r.score}/100`, `${r.score}分`))}</span>` : ''}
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

  const isDemoBatch = Boolean(b.demo || b.captain_state?.demo || String(b.captain_account_id || '').startsWith('demo'));
  const captainBusyNow =
    b.captain_state && ['planning', 'executing', 'reviewing', 'synthesizing'].includes(b.captain_state.phase);
  const round2BarHtml =
    tasks.length > 0
      ? `<div class="round2-bar">
          <div class="round2-summary">
            <strong style="display:inline-flex;align-items:center;gap:6px">${icon('zap', 'ic-xs ic-accent')}<span>${esc(tx('Focus Queue & Triage', '专注队列与控场台'))}</span></strong>
            <span class="muted small">
              ${
                focusCandidates.length > 0
                  ? tx(
                      `<strong class="tnum" style="color:var(--accent)">${focusCandidates.length}</strong> agent(s) awaiting review${batchApprovals.length ? ` (${batchApprovals.length} VM approval)` : ''}`,
                      `当前有 <strong class="tnum" style="color:var(--accent)">${focusCandidates.length}</strong> 位待你处理${batchApprovals.length ? `（含 ${batchApprovals.length} 条云审批）` : ''}`
                    )
                  : esc(tx('Zero blockers · Step through deliverables in Focus Queue to review & adopt', '全员无阻塞 · 可进入专注队列逐张审阅并标星采纳'))
              }
            </span>
          </div>
          <div class="btn-group">
            ${
              focusCandidates.length > 0
                ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-open-focus-todo">${icon('target', 'ic-xs')}<span>${esc(tx(`Focus Queue (${focusCandidates.length})`, `专注队列待办 (${focusCandidates.length})`))}</span></button>`
                : `<button type="button" class="btn-warm btn-sm" id="btn-open-focus-all">${icon('target', 'ic-xs')}<span>${esc(tx(`Focus Queue Review (${tasks.length})`, `专注队列验收 (${tasks.length})`))}</span></button>`
            }
            ${
              textWaitingTasks.length > 0 && !isDemoBatch
                ? `<button type="button" class="btn-warm btn-sm" id="btn-quick-default-all">${icon('zap', 'ic-xs')}<span>${esc(tx(`Reply All: Proceed with Defaults (${textWaitingTasks.length})`, `一键全回「按默认直接执行」 (${textWaitingTasks.length})`))}</span></button>`
                : ''
            }
            ${
              batchApprovals.length > 0
                ? `<button type="button" class="btn-warm btn-sm" id="btn-batch-approve-all">${icon('checkCircle', 'ic-xs')}<span>${esc(tx(`Approve All (${batchApprovals.length})`, `一键批准本批审批 (${batchApprovals.length})`))}</span></button>`
                : ''
            }
            ${
              !captainBusyNow && !isDemoBatch
                ? `<button type="button" class="btn-warm btn-sm" id="btn-captain-takeover">${icon('crown', 'ic-xs ic-accent')}<span>${esc(tx('Captain Takeover', '请队长接管本轮'))}</span></button>`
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
          <span class="status-badge st-${esc(b.status)}">${esc(statusLabel(b.status))}</span>
          &nbsp;·&nbsp;${esc(modeLabel)} &nbsp;·&nbsp;${esc(tx(`Completed ${b.completed_tasks} / ${b.total_tasks}`, `完成 ${b.completed_tasks} / 总计 ${b.total_tasks}`))}${b.failed_tasks ? esc(tx(` (${b.failed_tasks} failed)`, `（失败 ${b.failed_tasks}）`)) : ''}
          ${allMedia.length ? esc(tx(` · ${allMedia.length} media artifact(s)`, ` · 成片 ${allMedia.length} 个`)) : ''}
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>
      <div class="btn-group">
        <div class="mode-pills">
          <button type="button" class="mode-pill ${state.batchDisplayMode === 'compact' ? 'active' : ''}" data-batch-view="compact">${icon('layers', 'ic-xs')}<span>${esc(tx('Compact', '紧凑总览'))}</span></button>
          <button type="button" class="mode-pill ${state.batchDisplayMode === 'full' ? 'active' : ''}" data-batch-view="full">${icon('fileText', 'ic-xs')}<span>${esc(tx('Full View', '全文'))}</span></button>
          ${allMedia.length > 0 ? `<button type="button" class="mode-pill ${state.batchDisplayMode === 'gallery' ? 'active' : ''}" data-batch-view="gallery">${icon('layoutGrid', 'ic-xs')}<span>${esc(tx(`Gallery (${allMedia.length})`, `画廊 (${allMedia.length})`))}</span></button>` : ''}
        </div>
        ${!isDemoBatch ? `<button type="button" class="btn-warm btn-sm" id="btn-batch-sync">${icon('refresh', 'ic-xs')}<span>${esc(tx('Sync Cloud', '同步云端回执'))}</span></button>` : ''}
        ${isActive && !isDemoBatch ? `<button type="button" class="btn-warm-danger btn-sm" id="btn-batch-cancel">${esc(tx('Cancel Queue', '取消排队'))}</button>` : ''}
        ${b.failed_tasks > 0 && !isDemoBatch ? `<button type="button" class="btn-warm btn-sm" id="btn-batch-retry">${esc(tx(`Retry Failed (${b.failed_tasks})`, `重试失败 (${b.failed_tasks})`))} </button>` : ''}
        ${counts.starred > 0 ? `<a class="btn-warm-primary btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=md&starred=1&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">${icon('starFilled', 'ic-xs')}<span>${esc(tx(`Export Adopted (${counts.starred})`, `导出已采纳 (${counts.starred})`))}</span></a>` : ''}
        <a class="btn-warm-ghost btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=md&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">${esc(tx('Export MD', '导出 MD'))}</a>
        <a class="btn-warm-ghost btn-sm" href="/api/batches/${encodeURIComponent(b.id)}/export?format=json&token=${encodeURIComponent(UI_TOKEN)}" target="_blank">JSON</a>
      </div>
    </div>

    ${captainPanelHtml}
    ${round2BarHtml}

    ${
      state.batchDisplayMode !== 'gallery' && tasks.length > 0
        ? `<div class="triage-bar">
            <div class="triage-tabs">
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'all' ? 'active' : ''}" data-triage="all">${esc(tx(`All (${counts.all})`, `全部 (${counts.all})`))} </button>
              <button type="button" class="triage-tab warn-pill ${state.batchTriageFilter === 'waiting' ? 'active' : ''}" data-triage="waiting">${icon('clock', 'ic-xs')}<span>${esc(tx(`Awaiting Input (${counts.waiting})`, `待拍板 (${counts.waiting})`))}</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'unhandled' ? 'active' : ''}" data-triage="unhandled">${icon('filter', 'ic-xs')}<span>${esc(tx(`Unhandled (${counts.unhandled})`, `未处理 (${counts.unhandled})`))}</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'running' ? 'active' : ''}" data-triage="running">${icon('activity', 'ic-xs')}<span>${esc(tx(`Running (${counts.running})`, `执行中 (${counts.running})`))}</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'done' ? 'active' : ''}" data-triage="done">${icon('checkCircle', 'ic-xs')}<span>${esc(tx(`Delivered (${counts.done})`, `已交付 (${counts.done})`))}</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'starred' ? 'active' : ''}" data-triage="starred">${icon('starFilled', 'ic-xs')}<span>${esc(tx(`Adopted (${counts.starred})`, `已采纳 (${counts.starred})`))}</span></button>
              <button type="button" class="triage-tab ${state.batchTriageFilter === 'failed' ? 'active' : ''}" data-triage="failed">${icon('xCircle', 'ic-xs')}<span>${esc(tx(`Failed (${counts.failed})`, `失败/中止 (${counts.failed})`))}</span></button>
            </div>
            <div class="triage-actions">
              <button type="button" class="group-pill" data-batch-sel="visible">${esc(tx(`Select Visible (${visibleTasks.filter((x) => x.triage.key !== 'running').length})`, `勾选当前 (${visibleTasks.filter((x) => x.triage.key !== 'running').length})`))} </button>
              <button type="button" class="group-pill" data-batch-sel="invert">${esc(tx('Invert', '反选'))}</button>
              <button type="button" class="group-pill" data-batch-sel="none">${esc(tx('Clear', '清空'))}</button>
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
    return `<div class="quota-box"><div class="quota-top"><span class="muted">${esc(tx('Weekly quota not synced yet', '周配额尚未同步'))}</span><span class="muted small">${esc(tx('Click "Refresh Quotas" above', '点右上角「刷新全员配额」'))}</span></div></div>`;
  }
  const rem = typeof q.remaining_percent === 'number' ? q.remaining_percent : null;
  const fillCls = rem !== null ? (rem <= 15 ? 'low' : rem <= 35 ? 'mid' : '') : '';
  const planText = q.plan || 'Muse';
  const resetText = q.reset_label || q.subtitle || '';
  const cap = parseTokenCapacity(acc);
  const topup = cap ? tx(`${cap.label} tokens`, `配额包 ${cap.label} Token`) : q.topup_label || '';
  const remText =
    rem !== null
      ? tx(`Weekly ${rem}%`, `周余量 ${rem}%`)
      : q.state === 'UNLIMITED'
        ? tx('Unlimited', '无限配额')
        : planText;
  return `
    <div class="quota-box">
      <div class="quota-top tnum">
        <span><strong>${esc(remText)}</strong> <span class="muted">· ${esc(planText)}${topup ? ` · ${esc(topup)}` : ''}</span></span>
        <span class="muted small">${esc(resetText)}</span>
      </div>
      ${rem !== null ? `<div class="quota-track"><div class="quota-fill ${fillCls}" style="width:${rem}%"></div></div>` : ''}
    </div>
  `;
}

function renderMembers() {
  const activeList = getEnabledAccounts();
  const flaggedList = state.accounts.filter((a) => isFlaggedAccount(a));
  const reserveList = state.accounts.filter((a) => isReserveAccount(a));
  const ready = getReadyAccounts().length;
  const quotas = activeList
    .filter((a) => !isFlaggedAccount(a))
    .map((a) => a.quota?.remaining_percent)
    .filter((n) => typeof n === 'number');
  const totalCap = formatTotalCapacity(activeList.filter((a) => !isFlaggedAccount(a)));

  $('#st-total').textContent = `${activeList.length} / ${reserveList.length}`;
  $('#st-ready').textContent = ready;
  $('#st-avg-quota').textContent = totalCap
    ? totalCap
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

  // Session Health & Recovery Banner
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
          <strong>${icon('shield', 'ic-sm')} ${esc(tx('Session Health Circuit-Breaker Active:', '会话健康自动保护生效中：'))}</strong>
          ${tx(
            `<strong class="tnum">${flaggedList.length}</strong> session(s) need verification or sign-in refresh (paused from dispatch automatically). Assign a dedicated static ISP proxy in Settings before clicking <strong>Recover Session</strong>, or move to Standby Pool.`,
            `当前有 <strong class="tnum">${flaggedList.length}</strong> 个会话需完成验证或刷新登录（已自动暂停派单调度）。建议绑定干净独立静态路由后点击 <strong>恢复会话</strong>，或移入预备编队。`
          )}
        </div>
        <div class="btn-group">
          ${state.memberRoleTab !== 'flagged' ? `<button type="button" class="btn-warm btn-sm" id="btn-show-flagged-tab">${esc(tx(`View Recovery (${flaggedList.length})`, `查看待恢复 (${flaggedList.length})`))} </button>` : ''}
          ${activeFlagged.length > 0 ? `<button type="button" class="btn-warm-primary btn-sm" id="btn-bulk-demote-flagged">${icon('shield', 'ic-sm')} ${esc(tx(`Move to Standby (${activeFlagged.length})`, `批量转入预备编队 (${activeFlagged.length})`))} </button>` : ''}
        </div>
      `;
      $('#btn-show-flagged-tab')?.addEventListener('click', () => {
        state.memberRoleTab = 'flagged';
        renderMembers();
      });
      $('#btn-bulk-demote-flagged')?.addEventListener('click', async () => {
        if (
          !confirm(
            tx(
              `Move these ${activeFlagged.length} paused session(s) into Standby Pool?\n• 100% of historical runs, media artifacts, and chats are preserved\n• Releases their bound proxy ports cleanly`,
              `将这 ${activeFlagged.length} 位待恢复成员移入「预备编队」？\n• 全部历史任务、成片与聊天记录 100% 保留\n• 自动释放绑定的独立路由端口`
            )
          )
        ) {
          return;
        }
        const r = await api('POST', '/api/accounts/bulk-demote-flagged', {});
        toast(
          tx(
            `Moved ${r.count} agent(s) to Standby Pool (all history preserved)`,
            `已将 ${r.count} 位成员安全移入预备编队（历史成果全部保留）`
          )
        );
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
    `<option value="">${esc(t('members.allGroups'))} (${roleFiltered.length})</option>` +
    groups.map((g) => `<option value="${esc(g)}">${esc(localizeGroupName(g))}</option>`).join('');
  if (groups.includes(prev)) filterEl.value = prev;

  const q = ($('#acc-search').value || '').trim().toLowerCase();
  const groupVal = filterEl.value;
  const conflictSet = new Set(state.conflicts.conflictedAccountIds || []);

  const filtered = roleFiltered.filter((a) => {
    if (groupVal && a.group_name !== groupVal) return false;
    if (!q) return true;
    return [a.name, a.group_name, localizeGroupName(a.group_name), a.exit_region, a.notes, getTokenTag(a), parseTokenCapacity(a)?.label, a.proxy_masked]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const grid = $('#accounts-grid');
  if (filtered.length === 0) {
    const emptyMsg =
      state.memberRoleTab === 'reserve'
        ? tx(
            'Standby Pool is empty. Use "Batch Import (.txt)" and select "Standby Pool" to stage backup sessions without occupying active routing ports.',
            '预备编队目前为空。点击右上角「批量导入 (.txt)」并选择「导入到预备编队」，即可储备备用智能体会话（不占活跃路由端口），随时一键替补。'
          )
        : tx(
            'No squad agents connected yet — click "🔍 Auto-Detect Local Browser Session" or "+ Add Agent" above to connect in seconds.',
            '当前尚未添加智能体成员，点击上方「🔍 自动检测本机浏览器会话」或「+ 新增智能体」即可快速接入。'
          );
    grid.innerHTML = `<div class="warm-card empty-soft" style="grid-column:1/-1">${esc(emptyMsg)}</div>`;
    return;
  }

  const hasReadyReserve = reserveList.some((r) => r.has_cookie && r.status !== 'auth_expired');

  grid.innerHTML = filtered
    .map((a) => {
      const reserve = isReserveAccount(a);
      const isWarn = !reserve && (conflictSet.has(a.id) || isFlaggedAccount(a));
      const isFlagged = isFlaggedAccount(a);
      const isBroken = isFlagged || ['error', 'proxy_error'].includes(a.status);
      const stLabel = isFlagged ? statusLabel(a.status) : reserve ? tx('Standby', '预备待命') : statusLabel(a.status);
      const stCls = isFlagged ? `st-${esc(a.status)}` : reserve ? 'st-reserve' : `st-${esc(a.status)}`;
      const customTag = getTokenTag(a);
      const cap = parseTokenCapacity(a);
      const autoTokenBadge = cap ? `${cap.label} Tokens` : '';
      const videoLimited = Boolean(a.quota?.video_limited);
      const routeShort = a.proxy_missing
        ? tx('Proxy missing (fail-closed)', '路由已失效（Fail-Closed 阻断）')
        : a.proxy_masked
          ? a.proxy_masked.replace(/\s*\([^)]*\)$/, '')
          : reserve
            ? tx('Unassigned (auto-assigned on activation)', '未占端口（启用时自动分配）')
            : tx('Direct (system egress)', '直连（主出口）');

      const actionsHtml = isFlagged
        ? `
            <button class="btn-warm-primary btn-sm" data-act="revive">${icon('lifebuoy', 'ic-sm')} ${esc(tx('Recover Session', '恢复会话'))}</button>
            <button class="btn-warm btn-sm" data-act="revive-check">${icon('checkCircle', 'ic-sm')} ${esc(tx('Re-verify', '已验证复测'))}</button>
            ${
              !reserve && hasReadyReserve
                ? `<button class="btn-warm-ghost btn-sm" data-act="replace-reserve">${icon('repeat', 'ic-sm')} ${esc(tx('Hot-Swap Standby', '预备编队替补'))}</button>`
                : ''
            }
            ${!reserve ? `<button class="btn-warm-ghost btn-sm" data-act="demote">${esc(tx('To Standby', '转预备编队'))}</button>` : ''}
            <button class="btn-warm-ghost btn-sm" data-act="edit">${esc(tx('Route / Edit', '路由/设置'))}</button>
          `
        : reserve
          ? `
            <button class="btn-warm-primary btn-sm" data-act="promote">${icon('zap', 'ic-sm')} ${esc(tx('Activate', '启用入编'))}</button>
            <button class="btn-warm btn-sm" data-act="check">${esc(tx('Check Health', '测活 / 查额'))}</button>
            <button class="btn-warm-ghost btn-sm" data-act="edit">${esc(tx('Edit', '设置'))}</button>
            <button class="btn-warm-danger btn-sm" data-act="delete">${esc(tx('Remove', '移除'))}</button>
          `
          : `
            <button class="btn-warm-primary btn-sm" data-act="chat">${esc(tx('1:1 Chat', '单聊'))}</button>
            <button class="btn-warm btn-sm" data-act="chrome-login">${esc(a.has_cookie ? t('chat.openChrome') : tx('Chrome Sign-In', 'Chrome 登录'))}</button>
            <button class="btn-warm-ghost btn-sm" data-act="check">${esc(tx('Check', '测活'))}</button>
            ${
              hasReadyReserve
                ? `<button class="${isBroken ? 'btn-warm-primary' : 'btn-warm-ghost'} btn-sm" data-act="replace-reserve">${icon('repeat', 'ic-sm')} ${esc(tx('Hot-Swap', '替补'))}</button>`
                : ''
            }
            <button class="btn-warm-ghost btn-sm" data-act="demote">${esc(tx('Standby', '转预备'))}</button>
            <button class="btn-warm-ghost btn-sm" data-act="edit">${esc(tx('Edit', '设置'))}</button>
            <button class="btn-warm-danger btn-sm" data-act="delete">${esc(tx('Remove', '移除'))}</button>
          `;

      return `
        <div class="member-card ${isWarn ? 'warn-border' : ''} ${reserve ? 'is-reserve' : ''}" data-acc-id="${esc(a.id)}">
          <div class="member-head">
            <div class="member-id-box">
              <div class="avatar-sm" style="${avatarStyle(a.name)}">${esc(initialChar(a.name))}</div>
              <div style="min-width:0">
                <div class="member-title">
                  <span>${esc(a.name)}</span>
                  ${reserve ? `<span class="tag-chip reserve">${icon('shield', 'ic-xs')} ${esc(t('members.tabReserve'))}</span>` : `<span class="tag-chip">${esc(localizeGroupName(a.group_name))}</span>`}
                  ${autoTokenBadge ? `<span class="tag-chip token">${esc(autoTokenBadge)}</span>` : ''}
                  ${customTag && customTag !== autoTokenBadge ? `<span class="tag-chip token">${esc(customTag)}</span>` : ''}
                  ${videoLimited ? `<span class="tag-chip cool">${esc(tx('Media Cooldown', '视频冷却'))}</span>` : ''}
                </div>
                <div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(localizeStatusDetail(a))}</div>
              </div>
            </div>
            <span class="status-badge ${stCls}">${esc(stLabel)}</span>
          </div>

          ${renderQuotaGauge(a)}

          <div class="member-info">
            <div class="member-info-row"><span>${esc(tx('Egress Route', '网络路由'))}</span><span>${esc(routeShort)}</span></div>
            <div class="member-info-row"><span>${esc(tx('Region / Egress Type', '地区 / 出口类型'))}</span><span class="tnum" style="display:inline-flex;align-items:center;gap:5px">${ipPurityBadge(a.ip_type)}${a.exit_region ? `${esc(shortRegion(a) || a.exit_region)} · ${a.proxy_latency_ms ?? '-'}ms` : shortRegion(a) || (reserve ? tx('Standby', '待命') : tx('Unchecked', '未测活'))}</span></div>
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
        ? `${icon('clock', 'ic-sm')} ${esc(tx('Syncing cloud VM status across your active squad (~2–4s)…', '正在后台并行同步全员云主机状态（约 2–4 秒），请稍候…'))}`
        : `${icon('checkCircle', 'ic-sm')} ${esc(tx('All clear — zero agents are blocked on VM approvals or Secure Input Cards. New events push here live.', '当前没有任何智能体阻塞在云端操作审批或安全输入卡上。新产生的审阅项会实时推送。'))}`
    }</div>`;
    return;
  }

  const parts = [];
  if (state.approvals.length > 0) {
    parts.push(`<div class="intervention-section-title">${icon('flag', 'ic-sm')} ${esc(tx(`Cloud VM Action Approvals (${state.approvals.length})`, `云电脑操作审批 (${state.approvals.length})`))}</div>`);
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
                  <span class="tag-chip">${esc(localizeGroupName(ap.group_name || ''))}</span>
                  <span class="tag-chip token">${esc(ap.action_type || 'egress')}</span>
                </div>
              </div>
              <div class="btn-group">
                <button class="btn-warm-primary btn-sm" data-ap-decide="allow_once">${icon('check', 'ic-sm')} ${esc(tx('Approve Once', '批准本次'))}</button>
                ${canAlways ? `<button class="btn-warm btn-sm" data-ap-decide="allow_always">${icon('unlock', 'ic-sm')} ${esc(tx('Always Allow Domain', '始终允许此域'))}</button>` : ''}
                <button class="btn-warm-danger btn-sm" data-ap-decide="deny">${icon('x', 'ic-sm')} ${esc(tx('Deny', '拒绝'))}</button>
                <button class="btn-warm-ghost btn-sm" data-ap-chrome="${esc(ap.account_id)}" data-target-url="">${esc(t('chat.openChrome'))}</button>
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
    parts.push(`<div class="intervention-section-title" style="margin-top:8px">${icon('lock', 'ic-sm')} ${esc(tx(`Secure Input Cards (${state.pendingInputs.length})`, `安全输入卡队列 (${state.pendingInputs.length})`))}</div>`);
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
                <span class="tag-chip">${esc(card.batch_title?.slice(0, 18) || tx('Active Mission', '近期任务'))}</span>
              </div>
            </div>
            <div class="btn-group">
              <button class="btn-warm-primary btn-sm" data-ap-secure-idx="${idx}">${icon('lock', 'ic-sm')} ${esc(tx('Fill In-Place', '原位填写'))}</button>
              <button class="btn-warm-ghost btn-sm" data-ap-chrome="${esc(card.account_id)}" data-target-url="${esc(card.capture_url || '')}">${esc(t('chat.openChrome'))}</button>
              <button class="btn-warm-ghost btn-sm" data-ap-goto-batch="${esc(card.batch_id)}">${esc(tx('Open Batch', '回任务批次'))}</button>
            </div>
          </div>
          <div style="font-weight:600">${esc(card.subtitle || card.page_url || tx('Encrypted authentication required', '需要人工安全输入'))}</div>
          <div class="muted small">${esc(tx('Fields: ', '需填字段：'))}<code>${esc(card.username_label || tx('Username', '账号'))}</code> · <code>${esc(card.password_label || tx('Password', '密码'))}</code>${card.page_url ? ` · ${esc(card.page_url.slice(0, 80))}` : ''}</div>
          ${card.browser_state?.site_domain ? `<div class="muted small">${icon('globe', 'ic-xs')} ${esc(tx('Cloud Browser: ', '云端浏览器：'))}${esc(card.browser_state.activity_title || '')} (${esc(card.browser_state.site_domain)})</div>` : ''}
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
    .map((p) => {
      const lbl = localizeProxyPresetLabel(p.label);
      return `<button type="button" class="pill-btn" data-preset-url="${esc(p.url)}" data-preset-label="${esc(lbl)}">${esc(lbl)}</button>`;
    })
    .join('');

  const list = $('#proxies-list');
  if (state.proxies.length === 0) {
    list.innerHTML = `<div class="empty-soft">${esc(tx('Proxy pool is empty. Start the Local Multi-Port Router above or paste endpoints on the left.', '独立网络路由池为空。可在上方启动本机多端口路由池，或在左侧手动添加。'))}</div>`;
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
          <span class="status-badge ${p.status === 'ok' ? 'st-online' : p.status === 'error' ? 'st-error' : 'st-idle'}">${esc(p.status === 'ok' ? tx('Reachable', '连通') : p.status === 'error' ? tx('Unreachable', '不可达') : tx('Untested', '未测'))}</span>
          <button class="btn-warm-ghost btn-sm" data-px-act="test">${esc(tx('Test', '测试'))}</button>
          <button class="btn-warm-danger btn-sm" data-px-act="delete">${esc(tx('Remove', '删'))}</button>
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
    line.textContent = tx(
      'No local multi-port router binary detected; add SOCKS5/HTTP isolated proxies directly below.',
      '未检测到本机多端口路由内核；可在下方直接添加 SOCKS5 / HTTP 独立路由端点。'
    );
    startBtn.disabled = true;
    stopBtn.classList.add('hidden');
    return;
  }
  startBtn.disabled = false;
  if (st.running) {
    line.innerHTML = tx(
      `<span style="display:inline-flex;align-items:center;gap:6px;color:var(--ok);font-weight:600"><span style="width:7px;height:7px;border-radius:50%;background:var(--ok);display:inline-block"></span>Active</span> · Mapped <strong class="tnum">${st.count}</strong> isolated local ports (<code>127.0.0.1:${st.base_port}..${st.base_port + st.count - 1}</code>)`,
      `<span style="display:inline-flex;align-items:center;gap:6px;color:var(--ok);font-weight:600"><span style="width:7px;height:7px;border-radius:50%;background:var(--ok);display:inline-block"></span>运行中</span> · 已映射 <strong class="tnum">${st.count}</strong> 个本机独立端口 (<code>127.0.0.1:${st.base_port}..${st.base_port + st.count - 1}</code>)`
    );
    startBtn.textContent = t('clash.reapply');
    stopBtn.classList.remove('hidden');
  } else {
    line.innerHTML = tx(
      `Local router binary ready · Multi-port mapping idle${st.last_error ? ` · <span style="color:var(--danger)">${esc(st.last_error)}</span>` : ''}`,
      `已检测到本机路由内核 · 尚未启动独立端口映射${st.last_error ? ` · <span style="color:var(--danger)">${esc(st.last_error)}</span>` : ''}`
    );
    startBtn.textContent = t('clash.start');
    stopBtn.classList.add('hidden');
  }

  const sel = $('#clash-profile-select');
  if (state.clashProfiles.length > 0) {
    const prev = sel.value;
    sel.innerHTML = state.clashProfiles
      .map(
        (p) =>
          `<option value="${esc(p.uid)}">${esc(p.name)} (${tx(`${p.usable_count} endpoints`, `${p.usable_count} 个端点`)}${p.active ? tx(' · Active', ' · 当前使用') : ''})</option>`
      )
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
  preview.innerHTML = prof.nodes
    .slice(0, maxN)
    .map((n, idx) => `<span class="node-chip">:${basePort + idx} · ${esc(n.name)}</span>`)
    .join('');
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
    root.innerHTML = `<div class="empty-soft">${esc(t('chat.emptyPick'))}</div>`;
    return;
  }
  if (state.chatMessages.length === 0) {
    root.innerHTML = `<div class="empty-soft">${esc(t('chat.emptyStart'))}</div>`;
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
      return `<div class="msg-row assistant"><div class="msg-ai-body">${renderSafeMarkdown(m.text)}</div>${mediaHtml ? `<div class="media-strip" style="margin-top:8px">${mediaHtml}</div>` : ''}</div>`;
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
  const qStr =
    typeof acc?.quota?.remaining_percent === 'number'
      ? tx(` · Quota ${acc.quota.remaining_percent}%`, ` · 剩余配额 ${acc.quota.remaining_percent}%`)
      : '';
  $('#chat-active-meta').textContent = acc ? `${shortRegion(acc) || tx('Direct', '直连')}${qStr}` : '';

  const sel = $('#chat-session-select');
  sel.innerHTML = `<option value="">${esc(t('chat.mainThread'))}</option>`;

  if (presetSessionId) {
    const opt = document.createElement('option');
    opt.value = presetSessionId;
    opt.textContent = tx(`Isolated Thread (${presetSessionId.slice(0, 8)})`, `独立旁聊 (${presetSessionId.slice(0, 8)})`);
    sel.appendChild(opt);
    sel.value = presetSessionId;
    try {
      const live = await api(
        'GET',
        `/api/accounts/${encodeURIComponent(accountId)}/messages?sync=1&session_id=${encodeURIComponent(presetSessionId)}`
      );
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
          `<option value="">${esc(t('chat.mainThread'))}</option>` +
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
  const ready = getReadyAccounts();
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
      toast(tx(`Attached ${e.dataTransfer.files.length} file(s)`, `已附加 ${e.dataTransfer.files.length} 个文件`));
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
  const n = $('#home-shard-items').value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean).length;
  $('#home-shard-count').textContent = tx(`${n} items`, `${n} 条`);
});

$('#btn-home-opts').addEventListener('click', () => $('#home-opts-bar').classList.toggle('hidden'));

const ANTI_QUESTION_SUFFIX_ZH =
  '\n\n【执行约束】请直接按你判断最优的专业默认方案执行并交付最终成品，无需反问确认；如遇非关键缺省项请自行采用合理默认值并在结尾简注。';
const ANTI_QUESTION_SUFFIX_EN =
  '\n\n[Execution Rule] Proceed directly with your best engineering/creative judgment and professional defaults to deliver the complete artifact without asking clarifying questions; briefly note any minor assumptions at the end.';

function collectHomePayload(dryRun = false) {
  const ready = getReadyAccounts();
  const items = $('#home-shard-items').value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  let promptTpl = $('#home-prompt').value.trim();
  const isCaptain = state.dispatchMode === 'captain';
  if (
    promptTpl &&
    !isCaptain &&
    state.homeAntiQuestion &&
    !promptTpl.includes('【执行约束】') &&
    !promptTpl.includes('[Execution Rule]')
  ) {
    promptTpl = promptTpl + (getLang() === 'zh' ? ANTI_QUESTION_SUFFIX_ZH : ANTI_QUESTION_SUFFIX_EN);
  }

  let captainId = state.captainAccountId;
  let accIds = [...state.selectedMembers].filter((id) => !isCaptain || id !== captainId);

  // Unblock 1-Account Captain Mode: Single-Account Multi-Role Squad (Architect · Builder · Reviewer)
  if (isCaptain && ready.length === 1) {
    captainId = ready[0].id;
    state.captainAccountId = captainId;
    accIds = [ready[0].id];
  }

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
          captain_account_id: captainId,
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
    const ready = getReadyAccounts();
    const payload = collectHomePayload(true);
    if (ready.length === 0) {
      return toast(
        tx(
          'No active agent connected yet — click "⚡ Live 5-Agent Sandbox Demo" or auto-detect your browser session!',
          '当前未连接智能体 — 可点击「⚡ 5 智能体沙盒实战演示」或自动检测本机浏览器会话！'
        ),
        'err'
      );
    }
    if (payload.account_ids.length === 0 && !(state.dispatchMode === 'captain' && ready.length === 1)) {
      return toast(
        state.dispatchMode === 'captain'
          ? tx('Please select at least 1 squad agent besides the Captain', '请先选择至少 1 位非队长的执行智能体')
          : tx('Please select at least 1 agent to execute', '请先选择至少 1 位执行智能体'),
        'err'
      );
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
  const ready = getReadyAccounts();
  const prompt = $('#home-prompt').value.trim();
  if (!prompt && state.dispatchMode !== 'shard' && state.homeAttachments.length === 0) {
    return toast(tx('Please enter a mission prompt or attach a file first', '请先输入要派发的任务指令或附带文件'), 'err');
  }
  if (ready.length === 0) {
    return toast(
      tx(
        'No signed-in agent connected yet — click "⚡ Run 5-Agent Captain Demo" to try right away, or auto-detect your browser session!',
        '当前暂无已登录智能体 — 可点击上方「⚡ 免账号一键体验 5 智能体队长实战」，或自动检测本机浏览器会话！'
      ),
      'err'
    );
  }
  const payload = collectHomePayload(false);
  if (payload.account_ids.length === 0 && !(state.dispatchMode === 'captain' && ready.length === 1)) {
    return toast(
      state.dispatchMode === 'captain'
        ? tx('Please select at least 1 squad agent besides the Captain', '请先选择至少 1 位非队长的执行智能体')
        : tx('Please select at least 1 agent to execute', '请先选择至少 1 位执行智能体'),
      'err'
    );
  }
  const btn = $('#btn-home-send');
  btn.disabled = true;
  try {
    if (!payload.title) {
      const base =
        prompt ||
        (state.homeAttachments[0]?.filename
          ? tx(`File: ${state.homeAttachments[0].filename}`, `文件：${state.homeAttachments[0].filename}`)
          : tx('Squad Mission', '编队任务'));
      const prefix = state.homeMediaMode ? tx('[Media] ', '[出片] ') : '';
      payload.title = prefix + base.replace(/\s+/g, ' ').slice(0, 28) + (base.length > 28 ? '…' : '');
    }

    let res;
    try {
      res = await api('POST', '/api/batches', payload);
    } catch (err) {
      // Handle backend direct-egress safety confirmation (>=3 direct accounts without isolated routing)
      if (
        err.code === 'DIRECT_BATCH_SAFETY_GUARD' ||
        (/allowDirectBatch|direct/i.test(err.message || '') && /3|proxy|直连|出口|isolated/i.test(err.message || ''))
      ) {
        const proceed = confirm(
          `${err.message}\n\n${tx('Proceed with direct connection for this batch anyway?', '确认本次仍使用本机直连继续派发吗？')}`
        );
        if (!proceed) return;
        res = await api('POST', '/api/batches', {
          ...payload,
          allowDirectBatch: true,
          allow_direct_batch: true,
        });
      } else {
        throw err;
      }
    }

    const { batch } = res;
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
        ? tx(
            `Captain "${batch.captain_state?.captain_name || 'Captain'}" is orchestrating the squad`,
            `已交由队长「${batch.captain_state?.captain_name || '队长'}」统筹拆解并带队执行`
          )
        : tx(
            `Dispatched to ${batch.total_tasks} agent(s)`,
            `已并发派发给 ${batch.total_tasks} 位智能体执行`
          )
    );
    await openBatch(batch.id);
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
    if (!body) return toast(tx('Write a prompt in the composer first before saving as a template', '请先在输入框写好提示词再存为模板'), 'err');
    const title = prompt(
      tx('Short title for this reusable template:', '给这条常用模板起个短标题：'),
      body.slice(0, 18)
    );
    if (!title || !title.trim()) return;
    try {
      await api('POST', '/api/presets', {
        kind: 'dispatch',
        title: title.trim(),
        body,
        expect_media: state.homeMediaMode,
        anti_question: state.homeAntiQuestion,
      });
      toast(tx(`Saved template "${title.trim()}"`, `已保存模板「${title.trim()}」`));
      await refreshOverview();
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }
  const btn = e.target.closest('[data-preset-id]');
  if (!btn) return;
  const rawPreset = state.promptPresets.find((p) => p.id === btn.dataset.presetId);
  if (!rawPreset) return;
  const preset = localizePreset(rawPreset);
  setMediaMode(Boolean(preset.expect_media));
  setAntiQuestion(Boolean(preset.anti_question));
  $('#home-prompt').value = preset.body;
  if (preset.body.includes('{{item}}')) {
    setHomeMode('shard');
    if (!$('#home-shard-items').value.trim()) {
      $('#home-shard-items').value = tx('Module 1\nModule 2', '模块 1\n模块 2');
      $('#home-shard-count').textContent = tx('2 items', '2 条');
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
  if (btn) openBatch(btn.dataset.openBatch);
});

// ---- Batch Command Center Delegated Events & Group Reply Dock ----

async function submitInlineReply(taskId) {
  const input = document.querySelector(`[data-inline-input="${CSS.escape(taskId)}"]`);
  const text = (input?.value || '').trim();
  if (!text) return toast(tx('Enter a follow-up message first', '请输入要回复给该智能体的内容'), 'err');
  state.inlineReplyTaskId = null;
  try {
    await api('POST', `/api/tasks/${encodeURIComponent(taskId)}/followup`, { prompt: text });
    toast(tx('Follow-up sent (context preserved)', '已向该智能体发出追问（保留上下文）'));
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
          ? tasks.filter((x) => x.starred)
          : state.batchTriageFilter === 'unhandled'
            ? tasks.filter((x) => {
                const tr = classifyTask(x);
                const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, x));
                return hasAp || tr.key === 'waiting' || tr.key === 'failed' || (tr.key === 'done' && !x.starred);
              })
            : tasks.filter((x) => classifyTask(x).key === state.batchTriageFilter);
    const selectable = vis.filter((x) => x.status !== 'running' && x.status !== 'queued');
    if (act === 'visible') selectable.forEach((x) => state.selectedBatchTasks.add(x.id));
    else if (act === 'invert') {
      selectable.forEach((x) => {
        if (state.selectedBatchTasks.has(x.id)) state.selectedBatchTasks.delete(x.id);
        else state.selectedBatchTasks.add(x.id);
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
      .filter((x) => {
        const k = classifyTask(x).key;
        const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, x));
        return hasAp || k === 'waiting' || k === 'failed';
      })
      .map((x) => x.id);
    openFocusQueue(ids);
    return;
  }

  if (e.target.closest('#btn-open-focus-all')) {
    openFocusQueue((b.tasks || []).map((x) => x.id));
    return;
  }

  if (e.target.closest('#btn-quick-default-all')) {
    const ids = (b.tasks || [])
      .filter((x) => {
        const hasAp = state.approvals.some((ap) => approvalBelongsToTask(ap, x));
        return classifyTask(x).key === 'waiting' && !hasAp && !(x.pending_inputs || []).length && !x.has_secure_input;
      })
      .map((x) => x.id);
    if (ids.length === 0) return toast(tx('No agents currently waiting on text clarification', '当前没有纯文字待拍板的智能体'));
    const btn = $('#btn-quick-default-all');
    btn.disabled = true;
    try {
      const res = await api('POST', `/api/batches/${encodeURIComponent(b.id)}/followup`, {
        task_ids: ids,
        prompt: tx(
          'No further confirmation needed — proceed directly with your best engineering defaults and deliver the final result.',
          '不用再确认了，请按你判断最优的专业默认方案直接执行并交付最终成果。'
        ),
      });
      toast(
        tx(
          `Sent "Proceed with defaults" to ${res.dispatched} agent(s)`,
          `已一键向 ${res.dispatched} 位待拍板智能体发出「按默认直接执行」`
        )
      );
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
    return;
  }

  if (e.target.closest('#btn-batch-approve-all')) {
    const items = getBatchApprovals(b.tasks || []);
    if (items.length === 0) return toast(tx('No pending approvals bound to this batch', '本批次暂无待审批操作'));
    if (!confirm(tx(`Approve all ${items.length} VM action(s) in this batch once?`, `确认「批准本次」本批次的 ${items.length} 条云电脑操作？`))) return;
    try {
      const res = await api('POST', '/api/approvals/decide-batch', { items, decision: 'allow_once' });
      const okIds = new Set((res.results || []).filter((r) => r.ok).map((r) => `${r.account_id}:${r.approval_id}`));
      state.approvals = state.approvals.filter((a) => !okIds.has(`${a.account_id}:${a.approval_id}`));
      updateApprovalBadge();
      renderBatchDetail();
      toast(tx(`Approved ${res.decided} action(s)`, `已原地批准本批次 ${res.decided} 条审批`));
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  if (e.target.closest('#btn-captain-takeover')) {
    const btn = $('#btn-captain-takeover');
    btn.disabled = true;
    btn.textContent = tx('Taking over…', '队长接管中…');
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/takeover`, { max_rounds: 1 });
      toast(tx('Captain took over — reviewing outputs & synthesizing report…', '队长已接管本轮，正在自动巡检拍板并生成总报告…'));
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
      btn.innerHTML = `${icon('crown', 'ic-sm')} ${esc(tx('Captain Takeover', '请队长接管本轮'))}`;
    }
    return;
  }

  if (e.target.closest('#btn-captain-approve')) {
    const btn = $('#btn-captain-approve');
    btn.disabled = true;
    btn.textContent = tx('Dispatching…', '执行中…');
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/approve`, {});
      toast(tx('Plan approved — squad running in parallel', '已批准队长计划，编队并发执行中'));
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
    btn.textContent = tx('Synthesizing…', '汇总中…');
    try {
      await api('POST', `/api/batches/${encodeURIComponent(b.id)}/captain/synthesize`, {});
      toast(tx('Captain is re-synthesizing the executive report…', '队长正在重新验收与汇总总报告…'));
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
    btn.textContent = tx('Syncing…', '同步云端中…');
    try {
      const r = await api('POST', `/api/batches/${encodeURIComponent(b.id)}/sync`, {});
      toast(
        tx(
          `Synced ${r.synced} agent(s): ${r.new_messages} new message(s)`,
          `已同步 ${r.synced} 位智能体：新增 ${r.new_messages} 条汇报`
        )
      );
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(tx(`Sync failed: ${err.message}`, `同步失败：${err.message}`), 'err');
    } finally {
      if ($('#btn-batch-sync')) {
        $('#btn-batch-sync').disabled = false;
        $('#btn-batch-sync').innerHTML = `${icon('refresh', 'ic-sm')} ${esc(tx('Sync Cloud', '同步云端回执'))}`;
      }
    }
    return;
  }

  if (e.target.closest('#btn-batch-cancel')) {
    await api('POST', `/api/batches/${encodeURIComponent(b.id)}/cancel`);
    toast(tx('Cancelled queued tasks', '已取消排队任务'));
    await loadBatchDetail(b.id);
    return;
  }

  if (e.target.closest('#btn-batch-retry')) {
    await api('POST', `/api/batches/${encodeURIComponent(b.id)}/retry`);
    toast(tx('Retrying failed tasks', '已重新派发失败任务'));
    await loadBatchDetail(b.id);
    return;
  }

  const choiceBtn = e.target.closest('[data-choice-task]');
  if (choiceBtn) {
    const tid = choiceBtn.dataset.choiceTask;
    const text = choiceBtn.dataset.choiceText;
    choiceBtn.disabled = true;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(tid)}/followup`, { prompt: text });
      toast(tx(`Selected "${text.slice(0, 22)}" and resumed`, `已选定「${text.slice(0, 20)}」并继续执行`));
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
    syncBtn.textContent = tx('Syncing…', '拉取中…');
    try {
      const r = await api('POST', `/api/tasks/${encodeURIComponent(syncBtn.dataset.taskSync)}/sync`);
      toast(
        r.updated
          ? tx(`Synced ${r.new_count} new message(s)`, `已同步到 ${r.new_count} 条新消息`)
          : tx('No new cloud messages yet', '云端暂无更新消息')
      );
      await loadBatchDetail(b.id);
    } catch (err) {
      toast(err.message, 'err');
      syncBtn.disabled = false;
      syncBtn.innerHTML = `${icon('refresh', 'ic-sm')} ${esc(tx('Sync', '查新消息'))}`;
    }
    return;
  }

  const cancelBtn = e.target.closest('[data-task-cancel]');
  if (cancelBtn) {
    cancelBtn.disabled = true;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(cancelBtn.dataset.taskCancel)}/cancel`);
      toast(tx('Stopped agent execution', '已中止该智能体执行'));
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
      slot.innerHTML = `<div class="muted small">${esc(tx('Fetching live cloud browser snapshot…', '正在拉取云端浏览器实时画面…'))}</div><img src="${src}" />`;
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
      const r = await api('POST', `/api/accounts/${encodeURIComponent(chromeBtn.dataset.taskChrome)}/chrome/open`, {
        target_url: targetUrl,
      });
      toast(
        r.autoLoggedIn
          ? tx('Injected session and opened Isolated Chrome', '已自动注入会话并打开独立 Chrome')
          : tx('Opened agent’s Isolated Chrome window', '已打开该智能体独立 Chrome 窗口')
      );
    } catch (err) {
      toast(err.message, 'err');
    }
    return;
  }

  const rerunBtn = e.target.closest('[data-task-rerun]');
  if (rerunBtn) {
    const task = (b.tasks || []).find((x) => x.id === rerunBtn.dataset.taskRerun);
    const revised = prompt(
      tx('Rerun prompt (confirm as-is or refine):', '单条重跑提示词（直接确定按原词重跑，也可微调）：'),
      task?.prompt || ''
    );
    if (revised === null) return;
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(rerunBtn.dataset.taskRerun)}/rerun`, { prompt: revised.trim() });
      toast(tx('Rerunning task', '已单独重跑这条任务'));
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
  for (const tk of b.tasks || []) {
    if (classifyTask(tk).key === 'waiting') state.selectedBatchTasks.add(tk.id);
  }
  renderBatchDetail();
  if (state.selectedBatchTasks.size > 0) $('#batch-reply-input').focus();
});

$('#btn-dock-pick-done')?.addEventListener('click', () => {
  const b = state.activeBatch;
  if (!b) return;
  for (const tk of b.tasks || []) {
    if (tk.status !== 'running' && tk.status !== 'queued') state.selectedBatchTasks.add(tk.id);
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
      toast(tx(`Attached ${e.dataTransfer.files.length} file(s)`, `已附加 ${e.dataTransfer.files.length} 个文件`));
    }
  });
}

async function submitBatchGroupReply() {
  const b = state.activeBatch;
  if (!b) return;
  const prompt = $('#batch-reply-input').value.trim();
  if (!prompt && state.batchReplyAttachments.length === 0) {
    return toast(tx('Enter a follow-up message or attach a file first', '请先输入统一回话内容或附带新文件'), 'err');
  }
  let ids = [...state.selectedBatchTasks];
  if (ids.length === 0) {
    const waiting = (b.tasks || []).filter((x) => classifyTask(x).key === 'waiting').map((x) => x.id);
    if (
      waiting.length > 0 &&
      confirm(
        tx(
          `No cards checked — send this reply to all ${waiting.length} agent(s) currently awaiting input?`,
          `尚未勾选卡片，是否直接发送给当前全部 ${waiting.length} 位「待拍板」的智能体？`
        )
      )
    ) {
      ids = waiting;
      ids.forEach((id) => state.selectedBatchTasks.add(id));
    } else {
      return toast(tx('Select at least 1 agent card above first', '请先勾选至少 1 张智能体卡片'), 'err');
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
    toast(
      tx(
        `Sent unified follow-up to ${res.dispatched} agent(s) (context preserved)`,
        `已向 ${res.dispatched} 位智能体并发发出统一追问（保留各自上下文）`
      )
    );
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
  const rawPreset = state.promptPresets.find((p) => p.id === chip.dataset.quickReplyId);
  if (!rawPreset) return;
  const preset = localizePreset(rawPreset);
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
      pfList.innerHTML = `<div class="empty-soft" style="padding:20px">${esc(tx('No saved prefill profiles yet. Add one above or save directly when submitting a Secure Input Card.', '暂无已存预填档案。可在上方录入，或在填写安全输入卡时勾选同时存入预填本。'))}</div>`;
    } else {
      pfList.innerHTML = state.prefills
        .map(
          (pf) => `
          <div class="proxy-row">
            <div style="min-width:0">
              <div style="font-weight:600">${esc(pf.label)} ${pf.domain_pattern ? `<span class="tag-chip token mono">${esc(pf.domain_pattern)}</span>` : ''}</div>
              <div class="muted small mono">${esc(pf.username_preview || tx('(no username)', '（未填账号）'))} · ${pf.has_password ? `${icon('lock', 'ic-xs')} ${esc(tx('Encrypted password', '已加密密码'))}` : esc(tx('No password', '无密码'))}</div>
            </div>
            <button type="button" class="btn-warm-danger btn-sm" data-del-prefill="${esc(pf.id)}">${esc(tx('Remove', '删'))}</button>
          </div>`
        )
        .join('');
    }
  }

  const preList = $('#presets-list');
  if (preList) {
    if (state.promptPresets.length === 0) {
      preList.innerHTML = `<div class="empty-soft" style="padding:20px">${esc(tx('No templates yet', '暂无模板'))}</div>`;
    } else {
      preList.innerHTML = state.promptPresets
        .map(localizePreset)
        .map(
          (p) => `
          <div class="proxy-row">
            <div style="min-width:0">
              <div style="font-weight:600">${esc(stripLeadingEmoji(p.title))} <span class="tag-chip">${esc(p.kind === 'followup' ? tx('Follow-up', '快捷回话') : tx('Dispatch', '派单模板'))}</span></div>
              <div class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.body)}</div>
            </div>
            <button type="button" class="btn-warm-danger btn-sm" data-del-preset="${esc(p.id)}">${esc(tx('Remove', '删'))}</button>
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
  if (!username && !password) return toast(tx('Enter at least a username or password', '请至少填写账号或密码'), 'err');
  try {
    await api('POST', '/api/prefills', { label, domain_pattern, username, password });
    $('#pf-label').value = '';
    $('#pf-domain').value = '';
    $('#pf-user').value = '';
    $('#pf-pass').value = '';
    toast(tx('Saved to local encrypted Prefill Vault', '已加密存入本机预填本'));
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#prefills-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-del-prefill]');
  if (!btn) return;
  await api('DELETE', `/api/prefills/${encodeURIComponent(btn.dataset.delPrefill)}`);
  toast(tx('Removed prefill profile', '已删除该预填档案'));
  await refreshOverview();
});

$('#btn-save-preset')?.addEventListener('click', async () => {
  const kind = $('#pre-kind').value;
  const title = $('#pre-title').value.trim();
  const body = $('#pre-body').value.trim();
  if (!title || !body) return toast(tx('Enter both a title and template body', '请填写模板标题与内容'), 'err');
  try {
    await api('POST', '/api/presets', { kind, title, body });
    $('#pre-title').value = '';
    $('#pre-body').value = '';
    toast(tx('Template saved', '已保存模板'));
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#presets-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-del-preset]');
  if (!btn) return;
  await api('DELETE', `/api/presets/${encodeURIComponent(btn.dataset.delPreset)}`);
  toast(tx('Template deleted', '已删除模板'));
  await refreshOverview();
});

// ---- Approvals Events ----

$('#btn-approvals-refresh').addEventListener('click', () => refreshApprovals({ force: true }));

$('#btn-approvals-allow-all').addEventListener('click', async () => {
  if (
    !confirm(
      tx(
        `Approve all ${state.approvals.length} listed VM action(s) once?`,
        `确认「批准本次」列表中的全部 ${state.approvals.length} 项云电脑操作？`
      )
    )
  ) {
    return;
  }
  try {
    const res = await api('POST', '/api/approvals/decide-batch', { items: state.approvals, decision: 'allow_once' });
    const okIds = new Set((res.results || []).filter((r) => r.ok).map((r) => `${r.account_id}:${r.approval_id}`));
    state.approvals = state.approvals.filter((a) => !okIds.has(`${a.account_id}:${a.approval_id}`));
    updateApprovalBadge();
    renderApprovals();
    toast(tx(`Batch approved ${res.decided} action(s)`, `已批量批准 ${res.decided} 项操作`));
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
  $('#sec-card-title').innerHTML = `${icon('lock', 'ic-sm')} ${esc(t('modal.secTitle'))} · ${esc(card.account_name || '')}`;
  $('#sec-card-subtitle').textContent = card.subtitle || card.title || t('modal.secSubtitle');
  $('#sec-card-url').textContent = card.page_url || '';

  $('#sec-card-otp-wrap').classList.toggle('hidden', !isOtp);
  $('#sec-card-cred-wrap').classList.toggle('hidden', isOtp);
  $('#sec-card-otp').value = '';
  $('#sec-card-user').value = '';
  $('#sec-card-pass').value = '';
  $('#sec-card-pass').type = 'password';
  $('#btn-sec-toggle-pass').textContent = t('sec.show');
  $('#sec-card-persist').checked = true;
  if ($('#sec-card-save-prefill')) $('#sec-card-save-prefill').checked = true;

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
        `<span class="muted">${icon('zap', 'ic-xs')} ${esc(tx('1-Click Prefill:', '一键预填：'))}</span>` +
        list
          .slice(0, 5)
          .map((pf) => {
            const matched = isDomainPatternMatch(host, pf.domain_pattern);
            return `<button type="button" class="${matched ? 'btn-warm-primary' : 'group-pill'} btn-sm" data-use-prefill="${esc(pf.id)}">${matched ? icon('starFilled', 'ic-xs') + ' ' : ''}${esc(pf.label)} (${esc(pf.username_preview || tx('encrypted', '已加密'))})</button>`;
          })
          .join('');
    }
  }

  if (isOtp) {
    $('#sec-card-otp-label').textContent = card.verification_code_label || t('modal.secOtpLabel');
  } else {
    $('#sec-card-user-label').textContent = card.username_label || t('modal.secUserLabel');
    $('#sec-card-pass-label').textContent = card.password_label || t('modal.secPassLabel');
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
    toast(tx(`Filled "${prefill.label}" from local encrypted vault — review and submit`, `已从本机加密预填本填入「${prefill.label}」，请核对后提交`));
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
    if (!payload.verification_code) return toast(tx('Please enter the verification code', '请输入验证码'), 'err');
  } else {
    payload.username = $('#sec-card-user').value.trim();
    payload.password = $('#sec-card-pass').value;
    if (!payload.username && !payload.password) return toast(tx('Enter username/email or password', '请输入账号/邮箱或密码'), 'err');
  }

  const btn = $('#btn-submit-secure-input');
  btn.disabled = true;
  btn.textContent = tx('Encrypting & sending…', '加密提交中…');
  try {
    await api('POST', `/api/accounts/${encodeURIComponent(card.account_id)}/credentials-capture`, payload);
    const accName = card.account_name || '';
    state.pendingInputs = state.pendingInputs.filter(
      (c) => !(c.account_id === card.account_id && (card.id ? c.id === card.id : c.page_url === card.page_url))
    );
    closeSecureInputModal();
    updateApprovalBadge();
    renderApprovals();
    toast(tx(`Submitted encrypted credentials to "${accName}" cloud vault`, `已加密提交至「${accName}」云端保险库，智能体将自动继续执行`));
    if (state.view === 'batch' && state.activeBatchId) await loadBatchDetail(state.activeBatchId);
    if (!$('#modal-focus-queue')?.classList.contains('hidden')) renderFocusQueue();
  } catch (err) {
    toast(tx(`Submission failed: ${err.message}`, `提交失败：${err.message}`), 'err');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `${icon('lock', 'ic-sm')} <span>${esc(t('modal.secSubmit'))}</span>`;
  }
}

$('#btn-close-secure-modal')?.addEventListener('click', closeSecureInputModal);
$('#btn-cancel-secure-modal')?.addEventListener('click', closeSecureInputModal);
$('#btn-submit-secure-input')?.addEventListener('click', submitSecureInputCard);
$('#btn-sec-toggle-pass')?.addEventListener('click', () => {
  const el = $('#sec-card-pass');
  const show = el.type === 'password';
  el.type = show ? 'text' : 'password';
  $('#btn-sec-toggle-pass').textContent = show ? t('sec.hide') : t('sec.show');
});
$('#btn-sec-fallback-chrome')?.addEventListener('click', async () => {
  const card = state.activeSecureCard;
  if (!card) return;
  closeSecureInputModal();
  try {
    const r = await api('POST', `/api/accounts/${encodeURIComponent(card.account_id)}/chrome/open`, {
      target_url: card.capture_url || '',
    });
    toast(
      r.autoLoggedIn
        ? tx('Injected session and opened Isolated Chrome', '已自动注入登录态并打开独立 Chrome')
        : tx('Opened Isolated Chrome window', '已打开独立 Chrome 窗口')
    );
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
    openBatch(gotoBatch.dataset.apGotoBatch);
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
      slot.innerHTML = `<div class="muted small">${esc(tx('Fetching live cloud browser snapshot…', '正在拉取云端浏览器实时画面…'))}</div><img src="${src}" />`;
    }
    return;
  }
  const chromeBtn = e.target.closest('[data-ap-chrome]');
  if (chromeBtn) {
    const targetUrl = chromeBtn.dataset.targetUrl || '';
    const r = await api('POST', `/api/accounts/${encodeURIComponent(chromeBtn.dataset.apChrome)}/chrome/open`, {
      target_url: targetUrl,
    });
    toast(
      r.autoLoggedIn
        ? tx('Injected session and opened Isolated Chrome', '已自动注入会话并打开独立 Chrome')
        : tx('Opened Isolated Chrome window', '已打开独立 Chrome 窗口')
    );
    return;
  }
  const btn = e.target.closest('[data-ap-decide]');
  if (!btn) return;
  const idx = Number(btn.closest('[data-ap-idx]').dataset.apIdx);
  const ap = state.approvals[idx];
  if (!ap) return;
  btn.disabled = true;
  try {
    await api(
      'POST',
      `/api/accounts/${encodeURIComponent(ap.account_id)}/approvals/${encodeURIComponent(ap.approval_id)}/decide`,
      {
        decision: btn.dataset.apDecide,
        allow_always_scope: ap.allow_always_scope,
        message_revision: ap.message_revision,
      }
    );
    state.approvals = state.approvals.filter((x) => !(x.account_id === ap.account_id && x.approval_id === ap.approval_id));
    updateApprovalBadge();
    renderApprovals();
    toast(tx(`Decision submitted for "${ap.account_name}"`, `已对「${ap.account_name}」提交审批结果`));
  } catch (err) {
    toast(tx(`Approval failed: ${err.message}`, `审批失败：${err.message}`), 'err');
    btn.disabled = false;
  }
});

// ---- Modals & Squad Members Events ----

$$('[data-close-modal]').forEach((btn) =>
  btn.addEventListener('click', () => $(`#${btn.dataset.closeModal}`).classList.add('hidden'))
);

function syncAccountProxyModalFields() {
  const mode = $('#m-acc-proxy-mode').value;
  $('#m-acc-proxy-pool-wrap').classList.toggle('hidden', mode !== 'pool');
  $('#m-acc-proxy-custom-wrap').classList.toggle('hidden', mode !== 'custom');
}

function openAccountModal(account = null) {
  $('#modal-acc-title').textContent = account
    ? tx(`Agent Settings: ${account.name}`, `智能体设置：${account.name}`)
    : t('modal.accAddTitle');
  $('#m-acc-id').value = account?.id || '';
  $('#m-acc-name').value = account?.name || '';
  const defaultGroup = state.memberRoleTab === 'reserve' ? t('members.tabReserve') : t('modal.accGroupDefault');
  $('#m-acc-group').value = account?.group_name || defaultGroup;
  $('#m-acc-pool-role').value = account
    ? isReserveAccount(account)
      ? 'reserve'
      : 'active'
    : state.memberRoleTab === 'reserve'
      ? 'reserve'
      : 'active';
  $('#m-acc-token-tag').value = account ? getTokenTag(account) : '';
  $('#m-acc-notes').value = account?.notes || '';
  $('#m-acc-cookie').value = '';
  $('#m-acc-proxy-url').value = '';

  const poolSel = $('#m-acc-proxy-id');
  poolSel.innerHTML = state.proxies.length
    ? state.proxies.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('')
    : `<option value="">${esc(tx('Proxy pool is empty — add routes in Network & Settings first', '路由池为空，请先去「网络与设置」添加'))}</option>`;

  $('#m-acc-proxy-mode').value = account?.proxy_mode || 'direct';
  if (account?.proxy_id) poolSel.value = account.proxy_id;
  syncAccountProxyModalFields();
  $('#modal-account').classList.remove('hidden');
}

function syncBatchImportRoleDefaults() {
  const role = $('#m-batch-pool-role').value;
  if (role === 'reserve') {
    $('#m-batch-group').value = t('members.tabReserve');
    $('#m-batch-auto-proxy').checked = false;
  } else {
    $('#m-batch-group').value = t('modal.accGroupDefault');
    $('#m-batch-auto-proxy').checked = true;
  }
}

$('#m-acc-proxy-mode').addEventListener('change', syncAccountProxyModalFields);
$('#m-batch-pool-role').addEventListener('change', syncBatchImportRoleDefaults);
$('#btn-open-add-account').addEventListener('click', () => openAccountModal(null));
$('#btn-detect-local-members')?.addEventListener('click', () => detectLocalBrowserSession());
$('#btn-open-batch-import').addEventListener('click', () => {
  $('#m-batch-result').textContent = '';
  $('#m-batch-file-name').textContent = t('modal.batchPickHint');
  $('#m-batch-pool-role').value = 'reserve';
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
  $('#m-batch-file-name').textContent = tx(
    `Loaded: ${f.name} (${(content.length / 1024).toFixed(1)} KB)`,
    `已载入：${f.name}（${(content.length / 1024).toFixed(1)} KB）`
  );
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
    group_name:
      $('#m-acc-group').value.trim() ||
      (poolRole === 'reserve' ? t('members.tabReserve') : t('modal.accGroupDefault')),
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
      toast(tx('Agent settings saved', '已保存智能体设置'));
    } else {
      await api('POST', '/api/accounts', payload);
      toast(poolRole === 'reserve' ? tx('Added to Standby Pool', '已加入预备编队') : tx('Added squad agent', '已新增正式智能体'));
    }
    $('#modal-account').classList.add('hidden');
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-do-batch-import').addEventListener('click', async () => {
  const text = $('#m-batch-text').value.trim();
  if (!text) return toast(tx('Load a file or paste an agent manifest first', '请先选择文件或粘贴编队清单'), 'err');
  const poolRole = $('#m-batch-pool-role').value === 'reserve' ? 'reserve' : 'active';
  try {
    const res = await api('POST', '/api/accounts/batch-import', {
      text,
      pool_role: poolRole,
      default_group:
        $('#m-batch-group').value.trim() ||
        (poolRole === 'reserve' ? t('members.tabReserve') : t('modal.accGroupDefault')),
      auto_assign_proxy: poolRole === 'active' && $('#m-batch-auto-proxy').checked,
      update_existing: $('#m-batch-update-dup').checked,
    });
    const roleTxt = poolRole === 'reserve' ? t('members.tabReserve') : t('members.tabActive');
    $('#m-batch-result').textContent =
      tx(
        `Imported into "${roleTxt}": ${res.created.length} created, ${res.updated.length} refreshed, ${res.skipped.length} skipped, ${res.errors.length} error(s)`,
        `导入至「${roleTxt}」完成：新增 ${res.created.length}，刷新 ${res.updated.length}，跳过 ${res.skipped.length}，错误 ${res.errors.length}`
      ) + (res.errors.length ? '\n' + res.errors.slice(0, 5).join('\n') : '');
    toast(
      tx(
        `Imported (${roleTxt}): +${res.created.length} new, ${res.updated.length} refreshed`,
        `已导入${roleTxt}：新增 ${res.created.length}，刷新 ${res.updated.length}`
      )
    );
    if (poolRole === 'reserve' && res.created.length > 0) state.memberRoleTab = 'reserve';
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-refresh-quotas').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = tx('Syncing…', '拉取配额中…');
  try {
    const includeReserve = state.memberRoleTab !== 'active';
    const res = await api('POST', '/api/accounts/refresh-quotas', { include_reserve: includeReserve });
    toast(
      tx(
        `Synced live quotas for ${res.refreshed}/${res.total} agent(s)`,
        `已同步 ${res.refreshed}/${res.total} 位智能体实时配额`
      )
    );
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = t('members.refreshQuotas');
  }
});

$('#btn-check-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = tx('Checking…', '全员测活中…');
  try {
    const res = await api('POST', '/api/accounts/check-all');
    toast(tx(`Completed health check for ${res.checked} agent(s)`, `已完成 ${res.checked} 位智能体测活`));
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = t('members.healthCheck');
  }
});

async function autoAssignProxies() {
  try {
    const res = await api('POST', '/api/proxies/auto-assign', { include_main: false });
    toast(
      tx(
        `Interleaved isolated proxies across ${res.assigned} squad agent(s) (Primary untouched)`,
        `已按地区交错分配给 ${res.assigned} 位编队成员（主力组保持不变）`
      )
    );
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
      btn.textContent = tx('Checking…', '测活中…');
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/check`);
      const qTxt =
        typeof r.auth?.quota?.remaining_percent === 'number'
          ? tx(` · ${r.auth.quota.remaining_percent}% left`, ` · 剩余 ${r.auth.quota.remaining_percent}%`)
          : '';
      toast(r.ok ? `${acc.name}: ${tx('Online & Ready', '在线就绪')}${qTxt}` : `${acc.name}: ${r.error}`, r.ok ? 'ok' : 'err');
      await refreshOverview();
    } else if (act === 'revive') {
      await openReviveModal(id);
    } else if (act === 'revive-check') {
      btn.disabled = true;
      btn.textContent = tx('Verifying…', '复测中…');
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/check`);
      if (r.ok) {
        if (isReserveAccount(acc)) {
          await api('POST', `/api/accounts/${encodeURIComponent(id)}/promote`, { auto_assign_proxy: false });
        }
        state.selectedMembers.add(id);
        toast(tx(`"${acc.name}" session recovered and back online!`, `「${acc.name}」会话已恢复在线并重新入列`));
      } else {
        toast(tx(`"${acc.name}" verification pending: ${r.error}`, `「${acc.name}」尚未完成验证：${r.error}`), 'err');
      }
      await refreshOverview();
    } else if (act === 'chrome-login') {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/chrome/login`, { close_after_capture: false });
      const tzTip = r.timezone ? ` (${r.timezone} · ${r.lang})` : '';
      toast(r.proxyNote || tx(`Opened Isolated Chrome for "${acc.name}"${tzTip}`, `已打开「${acc.name}」独立 Chrome 窗口${tzTip}`));
      await refreshOverview();
    } else if (act === 'promote') {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/promote`, { auto_assign_proxy: true });
      toast(tx(`"${r.account.name}" activated into Active Squad`, `「${r.account.name}」已启用入编并分配独立路由`));
      state.selectedMembers.add(id);
      await refreshOverview();
    } else if (act === 'demote') {
      if (
        !confirm(
          tx(
            `Move "${acc.name}" to Standby Pool?\nAll historical missions, media artifacts, and chat logs stay 100% intact while releasing its bound proxy port.`,
            `将「${acc.name}」移入预备编队？\n其已完成的任务成果、视频/图片成片与聊天记录会 100% 保留在本机，同时释放占用的独立路由端口。`
          )
        )
      ) {
        return;
      }
      await api('POST', `/api/accounts/${encodeURIComponent(id)}/demote`, { release_proxy: true });
      state.selectedMembers.delete(id);
      toast(tx(`"${acc.name}" moved to Standby Pool (history preserved)`, `「${acc.name}」已移入预备编队（历史工作全部保留）`));
      await refreshOverview();
    } else if (act === 'replace-reserve') {
      if (
        !confirm(
          tx(
            `Hot-swap "${acc.name}" with a Standby Pool agent?\n• 100% of "${acc.name}"'s history and artifacts remain preserved\n• Its isolated proxy route transfers seamlessly to the incoming agent`,
            `用预备编队智能体替补「${acc.name}」？\n• 「${acc.name}」的全部历史任务、成片与对话 100% 保留\n• 原独立路由端口自动无缝移交给替补成员`
          )
        )
      ) {
        return;
      }
      const r = await api('POST', `/api/accounts/${encodeURIComponent(id)}/replace-with-reserve`, {});
      state.selectedMembers.delete(id);
      state.selectedMembers.add(r.promoted.id);
      toast(
        tx(
          `"${r.promoted.name}" hot-swapped in for "${r.retired.name}"`,
          `已由「${r.promoted.name}」替补「${r.retired.name}」入编，原路由已无缝移交`
        )
      );
      await refreshOverview();
    } else if (act === 'delete') {
      if (
        !confirm(
          tx(
            `Remove "${acc.name}" from Agent Squad?\nAll previously completed batch deliverables, downloaded media, and chat transcripts remain preserved locally.`,
            `确定移除「${acc.name}」？\n其已完成的历史任务记录、下载的成片文件与聊天记录仍会 100% 保留在本机。`
          )
        )
      ) {
        return;
      }
      await api('DELETE', `/api/accounts/${encodeURIComponent(id)}`);
      state.selectedMembers.delete(id);
      toast(tx(`Removed ${acc.name} (historical deliverables preserved)`, `已移除 ${acc.name}（历史产出已保留）`));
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
  const data = await api(
    'GET',
    `/api/accounts/${encodeURIComponent(state.chatAccountId)}/messages?session_id=${encodeURIComponent(state.chatSessionId)}`
  );
  state.chatMessages = data.messages || [];
  renderChatMessages();
});

$('#btn-chat-new-thread').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  const defTitle = tx('New Thread', '新话题');
  const title = prompt(tx('Isolated thread title:', '新旁聊标题：'), defTitle) || defTitle;
  try {
    const res = await api('POST', `/api/accounts/${encodeURIComponent(state.chatAccountId)}/sessions`, { title });
    await openChatAccount(state.chatAccountId, res.session_id);
    toast(tx('Created isolated thread', '已新建独立旁聊'));
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-chat-sync').addEventListener('click', async () => {
  if (!state.chatAccountId) return;
  try {
    const res = await api(
      'GET',
      `/api/accounts/${encodeURIComponent(state.chatAccountId)}/messages?sync=1&session_id=${encodeURIComponent(state.chatSessionId)}`
    );
    state.chatMessages = (res.messages || []).map((m) => ({ ...m, media: [] }));
    renderChatMessages();
    toast(tx(`Synced ${state.chatMessages.length} message(s)`, `已同步远端 ${state.chatMessages.length} 条记录`));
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
    toast(tx('Opened dedicated Isolated Chrome window', '已打开该智能体专属独立 Chrome'));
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
      toast(tx(`Attached ${e.dataTransfer.files.length} file(s)`, `已附加 ${e.dataTransfer.files.length} 个文件`));
    }
  });
}

async function sendDirectChat() {
  if (!state.chatAccountId) return toast(tx('Select an agent from the left sidebar first', '请先从左侧选择一位智能体'), 'err');
  const prompt = $('#chat-input').value.trim();
  if (!prompt && state.chatAttachments.length === 0) return;
  $('#chat-input').value = '';
  const btn = $('#btn-chat-send');
  btn.disabled = true;
  const bar = $('#chat-progress-bar');
  bar.classList.remove('hidden');
  bar.textContent = state.chatAttachments.length
    ? tx('Uploading attachments & dispatching…', '正在上传文件并发送给智能体…')
    : tx('Agent is thinking…', '智能体正在思考中…');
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

// ---- Multi-Port Router & Proxy Pool Events ----

$('#clash-profile-select').addEventListener('change', renderClashNodesPreview);
$('#clash-max-nodes').addEventListener('input', renderClashNodesPreview);
$('#clash-base-port').addEventListener('input', renderClashNodesPreview);

$('#btn-clash-scan').addEventListener('click', async () => {
  try {
    await scanClashProfiles();
    toast(tx(`Found ${state.clashProfiles.length} routing profile(s)`, `已扫描到 ${state.clashProfiles.length} 份路由配置`));
  } catch (err) {
    toast(err.message, 'err');
  }
});

$('#btn-clash-start').addEventListener('click', async (e) => {
  if (!$('#clash-profile-select').value) await scanClashProfiles();
  const uid = $('#clash-profile-select').value;
  if (!uid) return toast(tx('No routing profile found', '未找到可用路由配置'), 'err');
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = tx('Starting…', '启动中…');
  try {
    const res = await api('POST', '/api/clash/start', {
      profile_uids: [uid],
      base_port: Number($('#clash-base-port').value || 17901),
      max_nodes: Number($('#clash-max-nodes').value || 0),
      sync_to_pool: $('#clash-sync-pool').checked,
      auto_assign_accounts: $('#clash-auto-assign').checked,
    });
    state.clashStatus = res.clash;
    toast(tx(`Mapped ${res.clash.count} isolated local ports`, `已启动 ${res.clash.count} 个独立端口`));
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
  toast(tx('Stopped local multi-port router', '已停止本机多端口路由池'));
  await refreshOverview();
});

$('#btn-proxies-test-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = tx('Testing…', '测速中…');
  try {
    const res = await api('POST', '/api/proxies/test-all');
    toast(tx(`Benchmark complete: ${res.ok_count}/${res.tested} reachable`, `检测完成：${res.ok_count}/${res.tested} 连通`));
    await refreshOverview();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = t('proxy.testAll');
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
  const first = $('#proxy-bulk-input').value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s && !s.startsWith('#'));
  if (!first) return toast(tx('Enter at least one proxy line first', '请先填写一行路由地址'), 'err');
  const url = first.includes('|') ? first.split('|')[1].trim() : first;
  $('#proxy-test-out').textContent = tx('Testing connectivity…', '正在测试连通性…');
  try {
    const r = await api('POST', '/api/proxies/test', { url });
    const purityTxt =
      r.ip_type === 'residential'
        ? tx('Static ISP (Recommended)', '静态 ISP（推荐）')
        : r.ip_type === 'mobile'
          ? tx('Mobile Carrier', '移动网络')
          : r.ip_type === 'datacenter'
            ? tx('Datacenter', '数据中心')
            : tx('Standard Egress', '标准出口');
    $('#proxy-test-out').innerHTML = `<span style="color:var(--ok);display:inline-flex;align-items:center;gap:5px">${icon('checkCircle', 'ic-sm')} ${esc(tx('Reachable: ', '连通：'))}${esc(purityTxt)} · ${esc(r.exit_region || maskIp(r.exit_ip))} · ${r.latency_ms}ms${r.exit_timezone ? ` · ${esc(r.exit_timezone)}` : ''}${r.isp_org ? ` · ${esc(r.isp_org)}` : ''}</span>`;
  } catch (err) {
    $('#proxy-test-out').innerHTML = `<span style="color:var(--danger);display:inline-flex;align-items:center;gap:5px">${icon('xCircle', 'ic-sm')} ${esc(tx('Failed: ', '失败：'))}${esc(err.message)}</span>`;
  }
});

$('#btn-proxy-import').addEventListener('click', async () => {
  const bulk = $('#proxy-bulk-input').value.trim();
  if (!bulk) return toast(tx('Enter at least one proxy URL', '请输入至少一条路由地址'), 'err');
  try {
    const res = await api('POST', '/api/proxies', { bulk });
    toast(tx(`Added ${res.created.length} proxy endpoint(s)`, `已加入 ${res.created.length} 条路由端点`));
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
    btn.textContent = tx('…', '测中');
    try {
      const r = await api('POST', `/api/proxies/${encodeURIComponent(id)}/test`);
      const pTxt =
        r.ip_type === 'residential'
          ? tx('[Static ISP]', '[静态 ISP]')
          : r.ip_type === 'datacenter'
            ? tx('[Datacenter]', '[数据中心]')
            : r.ip_type === 'mobile'
              ? tx('[Mobile]', '[移动]')
              : '';
      toast(
        r.ok
          ? `${tx('Reachable', '连通')} ${pTxt}: ${r.exit_region || maskIp(r.exit_ip)} (${r.latency_ms}ms)`
          : `${tx('Unreachable', '不可达')}: ${r.error}`,
        r.ok ? 'ok' : 'err'
      );
      await refreshOverview();
    } catch (err) {
      toast(`${tx('Test failed', '测试失败')}: ${err.message}`, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = tx('Test', '测试');
    }
  } else if (btn.dataset.pxAct === 'delete') {
    await api('DELETE', `/api/proxies/${encodeURIComponent(id)}`);
    toast(tx('Removed proxy endpoint', '已删除路由端点'));
    await refreshOverview();
  }
});

// ---- Security & MCP Actions ----

$('#btn-toggle-token').addEventListener('click', () => {
  const el = $('#sec-api-token');
  const reveal = el.type === 'password';
  state.tokenRevealed = reveal;
  el.type = reveal ? 'text' : 'password';
  $('#btn-toggle-token').textContent = reveal ? t('sec.hide') : t('sec.show');
  renderSecuritySnippets(reveal);
});
$('#btn-copy-token').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('#sec-api-token').value);
  toast(tx('Copied local API Token', '已复制 API Token'));
});
$('#btn-rotate-token').addEventListener('click', async () => {
  if (
    !confirm(
      tx(
        'Rotating immediately invalidates the old token for extensions and MCP clients. Continue?',
        '轮换后旧 Token 立即失效，需同步更新扩展与 MCP 配置，是否继续？'
      )
    )
  ) {
    return;
  }
  await api('POST', '/api/settings/rotate-token');
  toast(tx('Rotated token — reloading session…', '已生成新 Token，正在刷新会话…'));
  setTimeout(() => location.reload(), 300);
});
$('#btn-copy-mcp').addEventListener('click', async () => {
  const realJson = state.settings ? JSON.stringify(state.settings.mcp_config, null, 2) : $('#sec-mcp-config').textContent;
  await navigator.clipboard.writeText(realJson);
  toast(tx('Copied MCP configuration with active token', '已复制包含真实 Token 的 MCP 配置'));
});

// ---- SSE Real-time Sync (Supports both dot & underscore event names) ----

function connectSse() {
  const es = new EventSource(`/api/events?token=${encodeURIComponent(UI_TOKEN)}`);
  es.addEventListener('connected', () => {
    state.sseState = 'online';
    renderSsePill();
  });
  es.onerror = () => {
    state.sseState = 'reconnecting';
    renderSsePill();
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
        state.approvals = [
          ...state.approvals.filter((x) => !(x.account_id === item.account_id && x.approval_id === item.approval_id)),
          item,
        ];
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
    toast(tx('Captured Muse browser session automatically', '已自动捕获 Muse 登录会话'));
    refreshOverview().catch(() => {});
  });

  es.addEventListener('account.revived', (ev) => {
    const d = JSON.parse(ev.data || '{}');
    toast(tx(`Session "${d.account_name || ''}" recovered and online`, `智能体「${d.account_name || ''}」会话已恢复在线`));
    if (state.reviveAccountId && d.account_id === state.reviveAccountId) {
      state.reviveSuccess = true;
      renderReviveModal();
    }
    refreshOverview().catch(() => {});
  });

  const onTaskProgress = (ev) => {
    const d = JSON.parse(ev.data || '{}');
    if (d.task_id && d.message) state.taskProgress.set(d.task_id, d.message);
    if (d.stage === 'approval_needed' && d.task_id) state.taskApprovalFlags.add(d.task_id);
    if (state.view === 'batch' && state.activeBatchId === d.batch_id) renderBatchDetail();
  };
  es.addEventListener('task.progress', onTaskProgress);
  es.addEventListener('task_progress', onTaskProgress);

  const onTaskUpdated = (ev) => {
    const d = JSON.parse(ev.data || '{}');
    const tid = d.task?.id || d.task_id;
    const bid = d.batch_id || d.task?.batch_id;
    if (tid) state.taskApprovalFlags.delete(tid);
    if (state.view === 'batch' && bid && state.activeBatchId === bid) {
      loadBatchDetail(bid).catch(() => {});
    }
  };
  es.addEventListener('task.updated', onTaskUpdated);
  es.addEventListener('task_updated', onTaskUpdated);

  const onBatchUpdated = (ev) => {
    const d = JSON.parse(ev.data || '{}');
    const batch = d.batch;
    const bid = batch?.id || d.batch_id;
    if (batch) {
      const idx = state.batches.findIndex((b) => b.id === batch.id);
      if (idx >= 0) state.batches[idx] = batch;
      else state.batches.unshift(batch);
      renderSidebarLists();
      if (state.view === 'batch' && state.activeBatchId === batch.id) {
        if (Array.isArray(batch.tasks)) {
          state.activeBatch = batch;
          renderBatchDetail();
        } else {
          loadBatchDetail(batch.id).catch(() => {});
        }
      }
    } else if (bid && state.view === 'batch' && state.activeBatchId === bid) {
      loadBatchDetail(bid).catch(() => {});
    }
  };
  es.addEventListener('batch.created', onBatchUpdated);
  es.addEventListener('batch_created', onBatchUpdated);
  es.addEventListener('batch.updated', onBatchUpdated);
  es.addEventListener('batch_updated', onBatchUpdated);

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
  if (!Array.isArray(taskIds) || taskIds.length === 0) return toast(tx('No items in queue', '当前没有待处理项'));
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
  const isDemoBatch = Boolean(b?.demo || b?.captain_state?.demo);

  if (!b || total === 0 || doneCount >= total || state.focusQueueIdx >= total) {
    $('#fq-title').innerHTML = `${icon('checkCircle', 'ic-sm')} ${esc(tx('Focus Queue Complete — Inbox Zero', '专注队列已清零'))}`;
    $('#fq-progress').textContent = `${total} / ${total}`;
    body.innerHTML = `<div class="rv-ok-banner" style="text-align:center;padding:28px 18px">${icon('checkCircle', 'ic-md')} ${esc(tx(`All ${total} agent item(s) in this queue have been reviewed!`, `已完成本批次全部 ${total} 位智能体的专注审阅！`))}</div>`;
    foot.innerHTML = `<button type="button" class="btn-warm-primary" id="btn-fq-done-close">${esc(tx('Back to Batch Overview', '回到批次总览'))}</button>`;
    $('#btn-fq-done-close')?.addEventListener('click', closeFocusQueue);
    return;
  }

  const tid = state.focusQueueIds[state.focusQueueIdx];
  const tk = (b.tasks || []).find((x) => x.id === tid);
  if (!tk) {
    advanceFocusQueue(tid);
    return;
  }
  const tr = classifyTask(tk);
  const memberApprovals = state.approvals.filter((ap) => approvalBelongsToTask(ap, tk));
  const pendingCards = Array.isArray(tk.pending_inputs) ? tk.pending_inputs : [];
  const choices = Array.isArray(tk.choices) ? tk.choices : [];
  const fPresets = state.promptPresets.filter((p) => p.kind === 'followup').map(localizePreset).slice(0, 4);

  $('#fq-title').innerHTML = `${icon('target', 'ic-sm')} ${esc(tx(`Focus Queue · ${tk.account_name}`, `专注处理 · ${tk.account_name}`))}`;
  $('#fq-progress').textContent = tx(
    `${state.focusQueueIdx + 1} / ${total} (${doneCount} cleared)`,
    `第 ${state.focusQueueIdx + 1} / ${total} 位（已处理 ${doneCount}）`
  );

  body.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div class="deliv-who">
        <div class="avatar-sm" style="${avatarStyle(tk.account_name)}">${esc(initialChar(tk.account_name))}</div>
        <div>
          <strong>${esc(tk.account_name)}</strong>
          ${tk.item_text ? `<span class="tag-chip" style="margin-left:6px">${esc(tk.item_text.slice(0, 36))}</span>` : ''}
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
                  <strong>${icon('flag', 'ic-sm')} ${esc(tx('VM Action Approval: ', '云端操作待审批：'))}</strong>${esc(ap.title)}
                  ${ap.domain ? `<div class="muted small mono">${esc(ap.domain)}</div>` : ''}
                </div>
                <div class="btn-group">
                  <button type="button" class="btn-warm-primary btn-sm" data-fq-ap="${idx}" data-fq-dec="allow_once">${icon('check', 'ic-sm')} ${esc(tx('Approve Once', '批准本次'))}</button>
                  <button type="button" class="btn-warm-danger btn-sm" data-fq-ap="${idx}" data-fq-dec="deny">${icon('x', 'ic-sm')} ${esc(tx('Deny', '拒绝'))}</button>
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
                  <strong>${icon('lock', 'ic-sm')} ${esc(card.subtitle || card.title || t('modal.secTitle'))}</strong>
                  <div class="muted small">${esc(card.page_url || '')}</div>
                </div>
                <button type="button" class="btn-warm-primary btn-sm" data-fq-sec="${idx}">${icon('lock', 'ic-sm')} ${esc(tx('Fill & Submit', '原位预填并提交'))}</button>
              </div>`
            )
            .join('')
        : ''
    }

    <div class="fq-section-label">${esc(tx('Current Deliverable', '当前汇报成果'))}</div>
    <div class="fq-reply-box">${tk.reply_text ? renderSafeMarkdown(tk.reply_text) : esc(tk.error_message || tx('(No text output yet)', '（尚无正文回复）'))}</div>

    ${
      choices.length > 0
        ? `<div class="fq-section-label">${esc(tx('1-Click Options (sends & advances automatically)', '点选选项（点击即发送并自动切下一位）'))}</div>
           <div class="choice-strip">${choices
             .flatMap((w) => w.options || [])
             .map((opt) => `<button type="button" class="choice-pill" data-fq-choice="${esc(opt)}">${icon('circleDot', 'ic-xs')} ${esc(opt)}</button>`)
             .join('')}</div>`
        : ''
    }

    ${
      !isDemoBatch
        ? `
          <div class="fq-section-label">${esc(tx('Quick Follow-up (sends & advances)', '一句快捷回话（点击即发送并切下一位）'))}</div>
          <div class="quick-reply-strip">
            ${fPresets
              .map((p) => `<button type="button" class="quick-reply-chip" data-fq-quick="${esc(p.body)}">${icon(presetIconName(p.title), 'ic-xs')} ${esc(stripLeadingEmoji(p.title))}</button>`)
              .join('')}
          </div>

          <div class="inline-reply-row">
            <input id="fq-custom-input" class="clean-input" placeholder="${esc(tx(`Reply to "${tk.account_name}" (⌘+Enter sends & advances)…`, `直接给「${tk.account_name}」回一句（⌘+Enter 发送并切下一位）…`))}" />
            <button type="button" class="btn-warm-primary btn-sm" id="btn-fq-send">${icon('arrowUp', 'ic-sm')} ${esc(tx('Send & Next', '发送并下一位'))}</button>
          </div>
        `
        : ''
    }
  `;

  foot.innerHTML = `
    ${!isDemoBatch ? `<button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-handoff" style="margin-right:auto">${esc(tx('1:1 Chat', '进单聊接管'))}</button>` : '<span style="margin-right:auto"></span>'}
    ${!isDemoBatch ? `<button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-rerun">${icon('refresh', 'ic-sm')} ${esc(tx('Rerun', '重跑'))}</button>` : ''}
    <button type="button" class="btn-warm btn-sm" id="btn-fq-star">${tk.starred ? `${icon('starFilled', 'ic-sm')} ${esc(tx('Adopted · Next', '已采纳 · 下一位'))}` : `${icon('star', 'ic-sm')} ${esc(tx('Adopt & Next', '采纳并下一位'))}`}</button>
    <button type="button" class="btn-warm-ghost btn-sm" id="btn-fq-skip">${esc(tx('Skip', '跳过'))} ${icon('arrowRight', 'ic-xs')}</button>
  `;

  async function sendFqReply(promptText) {
    const text = String(promptText || '').trim();
    if (!text) return toast(tx('Enter a message first', '请输入回话内容'), 'err');
    try {
      await api('POST', `/api/tasks/${encodeURIComponent(tk.id)}/followup`, { prompt: text });
      toast(tx(`Replied to "${tk.account_name}" — advancing to next`, `已回复「${tk.account_name}」，自动切换下一位`));
      advanceFocusQueue(tk.id);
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
        await api(
          'POST',
          `/api/accounts/${encodeURIComponent(ap.account_id)}/approvals/${encodeURIComponent(ap.approval_id)}/decide`,
          {
            decision: btn.dataset.fqDec,
            allow_always_scope: ap.allow_always_scope,
            message_revision: ap.message_revision,
          }
        );
        state.approvals = state.approvals.filter((x) => !(x.account_id === ap.account_id && x.approval_id === ap.approval_id));
        updateApprovalBadge();
        toast(tx(`Processed approval for "${tk.account_name}"`, `已处理「${tk.account_name}」云端审批`));
        if (memberApprovals.length <= 1 && pendingCards.length === 0) advanceFocusQueue(tk.id);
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
        account_id: tk.account_id,
        account_name: tk.account_name,
        task_id: tk.id,
        session_id: tk.session_id,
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
      if (!tk.starred) await api('POST', `/api/tasks/${encodeURIComponent(tk.id)}/star`, { starred: true });
      advanceFocusQueue(tk.id);
      loadBatchDetail(b.id).catch(() => {});
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  $('#btn-fq-skip')?.addEventListener('click', () => {
    const remaining = state.focusQueueIds.filter((id) => !state.focusQueueHandled.has(id));
    if (remaining.length <= 1) {
      toast(tx('Skipped (this is the last remaining item)', '已跳过（这是最后一项待处理记录）'));
      return;
    }
    advanceFocusQueue(null);
  });
  $('#btn-fq-rerun')?.addEventListener('click', async () => {
    await api('POST', `/api/tasks/${encodeURIComponent(tk.id)}/rerun`, { prompt: tk.prompt });
    toast(tx(`Rerunning "${tk.account_name}"`, `已重跑「${tk.account_name}」`));
    advanceFocusQueue(tk.id);
    loadBatchDetail(b.id).catch(() => {});
  });
  $('#btn-fq-handoff')?.addEventListener('click', async () => {
    closeFocusQueue();
    await openChatAccount(tk.account_id, tk.session_id || '');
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

// ---- Guided Session Health & Recovery Assistant Modal ----

async function openReviveModal(accountId) {
  state.reviveAccountId = accountId;
  state.reviveInfo = null;
  state.reviveSuccess = false;
  $('#modal-revive').classList.remove('hidden');
  $('#rv-title').innerHTML = `${icon('lifebuoy', 'ic-sm')} ${esc(t('modal.rvTitle'))}`;
  $('#rv-body').innerHTML = `<div class="empty-soft">${esc(tx('Loading session identity and isolated routing metadata…', '正在读取该智能体的会话标识与独立路由信息…'))}</div>`;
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

  $('#rv-title').innerHTML = `${icon('lifebuoy', 'ic-sm')} ${esc(tx(`Session Recovery · ${info.name}`, `会话恢复向导 · ${info.name}`))}`;
  $('#rv-progress').textContent =
    flagged.length > 0
      ? tx(`Pending ${pos >= 0 ? pos + 1 : 1} / ${flagged.length}`, `待恢复 ${pos >= 0 ? pos + 1 : 1} / ${flagged.length}`)
      : tx('All Healthy', '已全部就绪');
  const nextTopBtn = $('#btn-rv-next');
  if (nextTopBtn) {
    nextTopBtn.classList.toggle('hidden', !nextAcc);
    if (nextAcc) nextTopBtn.innerHTML = `${esc(tx(`Next (${nextAcc.name})`, `下一位 (${nextAcc.name})`))} ${icon('arrowRight', 'ic-xs')}`;
  }

  const proxyOptions = state.proxies
    .map((p) => {
      const tag =
        p.ip_type === 'residential'
          ? tx('Static ISP', '静态 ISP')
          : p.ip_type === 'datacenter'
            ? tx('Datacenter', '数据中心')
            : '';
      return `<option value="${esc(p.id)}" ${p.id === info.proxy_id ? 'selected' : ''}>${tag ? `[${esc(tag)}] ` : ''}${esc(p.label)}</option>`;
    })
    .join('');

  $('#rv-body').innerHTML = `
    ${
      state.reviveSuccess
        ? `<div class="rv-ok-banner">${icon('checkCircle', 'ic-sm')} ${esc(tx(`Session "${info.name}" is verified, online, and ready for dispatch!`, `智能体「${info.name}」会话已恢复在线，并自动恢复可派单状态！`))}</div>`
        : ''
    }

    <div class="rv-step">
      <div class="rv-step-title">
        <span>${esc(tx('① Confirm Account Email', '① 确认会话绑定邮箱'))}</span>
        ${info.has_pickup_url ? `<a class="btn-warm btn-sm" href="${esc(info.pickup_url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;white-space:nowrap;flex-shrink:0">${icon('mail', 'ic-sm')} ${esc(tx('Open Verification Inbox', '打开验证码收件页'))}</a>` : ''}
      </div>
      ${
        info.email
          ? `<div class="rv-email-row">
              <span>${esc(info.email)}</span>
              <button type="button" class="btn-warm-primary btn-sm" id="btn-rv-copy-email" style="white-space:nowrap;flex-shrink:0">${icon('copy', 'ic-sm')} ${esc(tx('Copy Email', '复制邮箱'))}</button>
            </div>`
          : `<div class="muted small">${esc(tx('No email recorded on this profile (you can add it under Agent Settings → Notes).', '当前未记录该会话邮箱（可在「智能体设置 → 备注」中补充）。'))}</div>`
      }
      ${
        info.has_pickup_url
          ? `<div class="muted small">${icon('lock', 'ic-xs')} ${esc(tx('Inbox URL is stored locally under AES-256-GCM encryption.', '验证收件地址采用本机 AES-256-GCM 加密保管。'))}</div>`
          : ''
      }
    </div>

    <div class="rv-step">
      <div class="rv-step-title">
        <span>${esc(tx('② Isolated Egress Route & Locale Alignment', '② 独立网络路由与时区对齐'))}</span>
        ${ipPurityBadge(info.ip_type)}
      </div>
      <div class="muted small">
        ${esc(tx('Active Route: ', '当前路由：'))}<strong>${esc(info.proxy_masked || tx('Direct (system egress)', '直连（主出口）'))}</strong> · ${esc(tx('Auto-aligned timezone ', '自动对齐时区 '))}<code>${esc(info.locale?.timezone || 'America/Los_Angeles')}</code> / <code>${esc(info.locale?.lang || 'en-US')}</code>
      </div>
      ${
        info.ip_type === 'datacenter'
          ? `<div class="muted small" style="color:var(--warn)">${icon('alertTriangle', 'ic-xs')} ${esc(tx('Currently bound to a shared datacenter IP — switching to a clean static ISP route below is recommended.', '当前绑定为共享数据中心出口，建议在下方切换为独立静态 ISP 路由后再验证。'))}</div>`
          : ''
      }
      ${
        state.proxies.length > 0
          ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="muted small">${esc(tx('Switch isolated route (optional):', '切换独立路由（可选）：'))}</span>
              <select id="rv-proxy-select" class="clean-input select-auto" style="flex:1!important;min-width:220px">
                <option value="">${esc(tx('Keep current route', '保持当前路由不变'))}</option>
                ${proxyOptions}
              </select>
            </div>`
          : ''
      }
    </div>

    <div class="rv-step">
      <div class="rv-step-title"><span>${esc(tx('③ Verify in Isolated Chrome → Auto-Resume', '③ 启动独立 Chrome 完成验证 → 自动恢复就绪'))}</span></div>
      <div class="muted small">${tx('Launches this agent’s isolated Chrome profile with existing session state and copies the email to your clipboard. Once verified, MuseFamily automatically restores the agent online.', '启动该智能体专属独立 Chrome 窗口并自动复制邮箱；完成官方验证后将自动恢复在线就绪状态。')}</div>
    </div>
  `;

  $('#rv-foot').innerHTML = `
    <button type="button" class="btn-warm-ghost" id="btn-rv-demote" style="margin-right:auto">${esc(tx('Move to Standby Pool', '先转预备编队（保留成果）'))}</button>
    <button type="button" class="btn-warm" id="btn-rv-check">${icon('checkCircle', 'ic-sm')} ${esc(tx('I’ve Verified — Re-check Now', '已完成验证，立即复测'))}</button>
    ${
      state.reviveSuccess && nextAcc
        ? `<button type="button" class="btn-warm-primary" id="btn-rv-go-next">${esc(tx(`Recover Next (${nextAcc.name})`, `继续恢复下一位 (${nextAcc.name})`))} ${icon('arrowRight', 'ic-xs')}</button>`
        : `<button type="button" class="btn-warm-primary" id="btn-rv-launch">${icon('globe', 'ic-sm')} ${esc(tx('Launch Isolated Chrome', '启动独立 Chrome 验证'))}</button>`
    }
  `;

  $('#btn-rv-copy-email')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(info.email);
    toast(tx(`Copied email for "${info.name}"`, `已复制「${info.name}」的邮箱`));
  });
  $('#btn-rv-launch')?.addEventListener('click', async () => {
    const chosenProxyId = $('#rv-proxy-select')?.value || '';
    if (info.email) {
      navigator.clipboard.writeText(info.email).catch(() => {});
    }
    const btn = $('#btn-rv-launch');
    btn.disabled = true;
    btn.textContent = tx('Launching Chrome…', '正在启动独立 Chrome…');
    try {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/revive`, {
        ...(chosenProxyId ? { proxy_id: chosenProxyId } : {}),
      });
      toast(
        tx(
          `Launched Isolated Chrome for "${info.name}" (timezone ${r.timezone})`,
          `已启动「${info.name}」独立 Chrome（时区 ${r.timezone}）`
        )
      );
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      if ($('#btn-rv-launch')) {
        $('#btn-rv-launch').disabled = false;
        $('#btn-rv-launch').innerHTML = `${icon('globe', 'ic-sm')} ${esc(tx('Re-open Isolated Chrome', '重新打开独立 Chrome'))}`;
      }
    }
  });
  $('#btn-rv-check')?.addEventListener('click', async () => {
    const btn = $('#btn-rv-check');
    btn.disabled = true;
    btn.textContent = tx('Checking…', '复测中…');
    try {
      const r = await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/check`);
      if (r.ok) {
        const curAcc = state.accounts.find((a) => a.id === info.id);
        if (curAcc && isReserveAccount(curAcc)) {
          await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/promote`, { auto_assign_proxy: false });
        }
        state.reviveSuccess = true;
        state.selectedMembers.add(info.id);
        toast(tx(`Session "${info.name}" recovered and online!`, `智能体「${info.name}」会话已恢复在线！`));
        await refreshOverview();
        renderReviveModal();
      } else {
        toast(tx(`"${info.name}" verification pending: ${r.error}`, `「${info.name}」尚未通过验证：${r.error}`), 'err');
        btn.disabled = false;
        btn.innerHTML = `${icon('checkCircle', 'ic-sm')} ${esc(tx('I’ve Verified — Re-check Now', '已完成验证，立即复测'))}`;
      }
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
      btn.innerHTML = `${icon('checkCircle', 'ic-sm')} ${esc(tx('I’ve Verified — Re-check Now', '已完成验证，立即复测'))}`;
    }
  });
  $('#btn-rv-demote')?.addEventListener('click', async () => {
    await api('POST', `/api/accounts/${encodeURIComponent(info.id)}/demote`, { release_proxy: true });
    toast(tx(`Moved "${info.name}" to Standby Pool (history preserved)`, `已将「${info.name}」移入预备编队（历史成果全部保留）`));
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

// ---- Boot ----

applyStaticI18n();
initTheme();
renderSsePill();
refreshOverview()
  .then(() => {
    connectSse();
    if (!state.approvalsScannedAt || Date.now() - state.approvalsScannedAt > 45_000) {
      refreshApprovals({ force: false, silent: true }).catch(() => {});
    }
  })
  .catch((err) => toast(tx(`Initialization failed: ${err.message}`, `初始化失败: ${err.message}`), 'err'));
