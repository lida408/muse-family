/**
 * Strict per-account proxy normalization, masking, and same-IP conflict detection.
 * Supports http://, https://, socks5://, socks5h:// with optional user:pass credentials.
 */
import crypto from 'node:crypto';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);

export const PROXY_PRESETS = [
  { id: 'clash', label: 'Clash 默认', url: 'http://127.0.0.1:7890' },
  { id: 'clash-verge', label: 'Clash Verge', url: 'http://127.0.0.1:7897' },
  { id: 'v2rayn', label: 'v2rayN / Sing-box', url: 'http://127.0.0.1:10808' },
  { id: 'socks', label: '本地 SOCKS5', url: 'socks5h://127.0.0.1:1080' },
];

export function normalizeProxyUrl(rawUrl, { username = '', password = '' } = {}) {
  if (!rawUrl || !String(rawUrl).trim()) return null;
  let text = String(rawUrl).trim();
  if (!/^[a-zA-Z0-9+.-]+:\/\//.test(text)) {
    text = `http://${text}`;
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('无效代理地址格式（请检查协议、主机与端口）');
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`不支持的代理协议 ${parsed.protocol}（仅支持 http / https / socks5 / socks5h）`);
  }
  if (!parsed.hostname) {
    throw new Error('代理地址缺少主机名');
  }

  // Upgrade socks5:// to socks5h:// so DNS resolution also goes through the proxy (prevents DNS leaks)
  if (parsed.protocol === 'socks5:') {
    parsed.protocol = 'socks5h:';
  }

  if (username && !parsed.username) {
    parsed.username = encodeURIComponent(username);
  }
  if (password && !parsed.password) {
    parsed.password = encodeURIComponent(password);
  }

  const normalized = parsed.toString().replace(/\/$/, '');
  const masked = maskProxyUrl(normalized);
  const fingerprint = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);

  return {
    url: normalized,
    masked,
    protocol: parsed.protocol.replace(':', ''),
    host: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? '443' : parsed.protocol === 'http:' ? '80' : '1080'),
    hasAuth: Boolean(parsed.username || parsed.password),
    fingerprint,
  };
}

export function maskProxyUrl(rawUrl) {
  if (!rawUrl) return '直连 (Direct)';
  try {
    const u = new URL(rawUrl);
    const auth = u.username || u.password ? `${u.username ? decodeURIComponent(u.username) : '***'}:****@` : '';
    const port = u.port ? `:${u.port}` : '';
    return `${u.protocol}//${auth}${u.hostname}${port}`;
  } catch {
    return '***';
  }
}

/**
 * Convert a proxy URL into Chrome's `--proxy-server` flag (host:port without credentials;
 * authenticated proxies are noted cleanly).
 */
export function toChromeProxyArg(rawUrl) {
  if (!rawUrl) return null;
  const u = new URL(rawUrl);
  const scheme = u.protocol === 'socks5h:' ? 'socks5' : u.protocol.replace(':', '');
  const port = u.port ? `:${u.port}` : '';
  return {
    flag: `${scheme}://${u.hostname}${port}`,
    hasAuth: Boolean(u.username || u.password),
  };
}

/**
 * Analyze all enabled accounts to detect shared exit IPs or shared proxy routes.
 * Helps prevent Meta anti-abuse correlation across 10-20+ accounts.
 */
export function detectIpConflicts(accounts) {
  const byExitIp = new Map();
  const byProxyMasked = new Map();
  const directAccounts = [];

  for (const acc of accounts) {
    if (!acc.enabled) continue;
    if (acc.exit_ip) {
      const list = byExitIp.get(acc.exit_ip) || [];
      list.push({ id: acc.id, name: acc.name });
      byExitIp.set(acc.exit_ip, list);
    }
    if (acc.proxy_mode === 'direct' || !acc.proxy_masked) {
      directAccounts.push({ id: acc.id, name: acc.name });
    } else {
      const list = byProxyMasked.get(acc.proxy_masked) || [];
      list.push({ id: acc.id, name: acc.name });
      byProxyMasked.set(acc.proxy_masked, list);
    }
  }

  const conflicts = [];
  const conflictedAccountIds = new Set();

  for (const [ip, list] of byExitIp.entries()) {
    if (list.length > 1) {
      const p = String(ip).split('.');
      const maskedIp = p.length === 4 ? `${p[0]}.*.*.${p[3]}` : '***';
      conflicts.push({
        type: 'same_exit_ip',
        key: maskedIp,
        severity: list.length >= 3 ? 'high' : 'info',
        message: `${list.length} 个成员共用同一出口 (${maskedIp})`,
        accounts: list,
      });
      if (list.length >= 3) list.forEach((a) => conflictedAccountIds.add(a.id));
    }
  }

  for (const [proxy, list] of byProxyMasked.entries()) {
    if (list.length > 1) {
      const alreadySameIp = list.every((a) => conflictedAccountIds.has(a.id));
      conflicts.push({
        type: 'same_proxy_route',
        key: proxy,
        severity: alreadySameIp || list.length < 3 ? 'info' : 'medium',
        message: `${list.length} 个成员绑定了相同代理 (${proxy})`,
        accounts: list,
      });
      if (list.length >= 3) list.forEach((a) => conflictedAccountIds.add(a.id));
    }
  }

  if (directAccounts.length >= 3) {
    conflicts.push({
      type: 'multiple_direct',
      key: 'direct',
      severity: 'medium',
      message: `${directAccounts.length} 个成员未配置独立代理（共享本机网络出口）`,
      accounts: directAccounts,
    });
    directAccounts.forEach((a) => conflictedAccountIds.add(a.id));
  }

  return {
    conflicts,
    conflictedAccountIds: [...conflictedAccountIds],
  };
}

const REGION_PATTERNS = [
  ['美国', /美国|\bUS\b|USA|Los Angeles|San Jose|Seattle|New York|Silicon/i, 1],
  ['日本', /日本|\bJP\b|Tokyo|Osaka|Japan/i, 2],
  ['新加坡', /新加坡|\bSG\b|Singapore/i, 3],
  ['英国', /英国|英國|\bUK\b|\bGB\b|London/i, 4],
  ['德国', /德国|德國|\bDE\b|Frankfurt|Germany/i, 5],
  ['韩国', /韩国|韓國|\bKR\b|Seoul|Korea/i, 6],
  ['加拿大', /加拿大|\bCA\b|Canada|Toronto|Vancouver/i, 7],
  ['荷兰', /荷兰|荷蘭|\bNL\b|Amsterdam|Netherlands/i, 8],
  ['法国', /法国|法國|\bFR\b|Paris|France/i, 9],
  ['澳洲', /澳|\bAU\b|Sydney|Australia/i, 10],
  // Put TW & HK shared nodes last because Meta applies much stricter checkpoint sweeps on them
  ['台湾', /台湾|台灣|\bTW\b|Taipei|Taiwan/i, 85],
  ['香港', /香港|\bHK\b|Hong Kong/i, 90],
];

export function detectProxyRegion(proxy) {
  const text = `${proxy?.label || ''} ${proxy?.exit_region || ''}`;
  for (const [region, re, priority] of REGION_PATTERNS) {
    if (re.test(text)) return { region, priority };
  }
  return { region: '其他', priority: 50 };
}

const LOCALE_RULES = [
  [/New York|Ashburn|Virginia|Miami|Boston|Atlanta|Washington|US East|美东/i, { timezone: 'America/New_York', lang: 'en-US' }],
  [/Chicago|Dallas|Houston|Austin|Texas|Denver|US Central|美中/i, { timezone: 'America/Chicago', lang: 'en-US' }],
  [/美国|\bUS\b|USA|Los Angeles|San Jose|Seattle|Silicon|San Francisco|Phoenix|California|美西/i, { timezone: 'America/Los_Angeles', lang: 'en-US' }],
  [/英国|英國|\bUK\b|\bGB\b|London|Manchester/i, { timezone: 'Europe/London', lang: 'en-GB' }],
  [/德国|德國|\bDE\b|Frankfurt|Berlin|Munich|Germany/i, { timezone: 'Europe/Berlin', lang: 'de-DE' }],
  [/法国|法國|\bFR\b|Paris|France/i, { timezone: 'Europe/Paris', lang: 'fr-FR' }],
  [/荷兰|荷蘭|\bNL\b|Amsterdam|Netherlands/i, { timezone: 'Europe/Amsterdam', lang: 'nl-NL' }],
  [/加拿大|\bCA\b|Toronto|Montreal|Canada/i, { timezone: 'America/Toronto', lang: 'en-CA' }],
  [/Vancouver/i, { timezone: 'America/Vancouver', lang: 'en-CA' }],
  [/日本|\bJP\b|Tokyo|Osaka|Japan/i, { timezone: 'Asia/Tokyo', lang: 'ja-JP' }],
  [/新加坡|\bSG\b|Singapore/i, { timezone: 'Asia/Singapore', lang: 'en-SG' }],
  [/韩国|韓國|\bKR\b|Seoul|Korea/i, { timezone: 'Asia/Seoul', lang: 'ko-KR' }],
  [/澳洲|澳大利亚|\bAU\b|Sydney|Melbourne|Australia/i, { timezone: 'Australia/Sydney', lang: 'en-AU' }],
  [/台湾|台灣|\bTW\b|Taipei|Chang-hua|Taiwan/i, { timezone: 'Asia/Taipei', lang: 'zh-TW' }],
  [/香港|\bHK\b|Hong Kong/i, { timezone: 'Asia/Hong_Kong', lang: 'zh-HK' }],
];

/**
 * Infer a consistent IANA timezone + browser language for an account's isolated Chrome
 * so the browser never leaks a "US IP + Asia/Shanghai UTC+8 timezone" mismatch fingerprint.
 */
export function inferLocaleForAccount(account) {
  const exactTz = String(account?.exit_timezone || '').trim();
  const hint = `${account?.exit_region || ''} ${account?.proxy_masked || ''} ${exactTz}`;
  let matched = null;
  for (const [re, loc] of LOCALE_RULES) {
    if (re.test(hint)) {
      matched = loc;
      break;
    }
  }
  const timezone = exactTz || matched?.timezone || 'America/Los_Angeles';
  const lang = matched?.lang || (timezone.startsWith('Europe/London') ? 'en-GB' : timezone.startsWith('Asia/Tokyo') ? 'ja-JP' : timezone.startsWith('Asia/Singapore') ? 'en-SG' : 'en-US');
  return { timezone, lang };
}

function parseMultiplier(label = '') {
  const m = String(label).match(/(\d+(?:\.\d+)?)\s*x/i);
  return m ? parseFloat(m[1]) : 1.0;
}

/**
 * Interleave proxies across different countries/regions (and prefer lower traffic multipliers
 * & Muse-friendly non-HK regions first) so sequential accounts spread across diverse exits.
 */
export function interleaveProxiesByRegion(proxies) {
  const buckets = new Map(); // region -> { priority, items: [] }
  for (const px of proxies || []) {
    const { region, priority } = detectProxyRegion(px);
    if (!buckets.has(region)) buckets.set(region, { region, priority, items: [] });
    buckets.get(region).items.push(px);
  }

  for (const b of buckets.values()) {
    b.items.sort((a, bItem) => {
      const ma = parseMultiplier(a.label);
      const mb = parseMultiplier(bItem.label);
      if (ma !== mb) return ma - mb;
      return String(a.label || '').localeCompare(String(bItem.label || ''));
    });
  }

  // Split preferred (priority < 80) and fallback (e.g. HK priority >= 80)
  const orderedBuckets = [...buckets.values()].sort((a, b) => a.priority - b.priority);
  const primary = orderedBuckets.filter((b) => b.priority < 80);
  const fallback = orderedBuckets.filter((b) => b.priority >= 80);

  const result = [];
  const drainRoundRobin = (group) => {
    let added = true;
    while (added) {
      added = false;
      for (const b of group) {
        if (b.items.length > 0) {
          result.push(b.items.shift());
          added = true;
        }
      }
    }
  };
  drainRoundRobin(primary);
  drainRoundRobin(fallback);
  return result;
}
