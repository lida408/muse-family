/**
 * Universal Meta Muse (muse.ai) cookie parser and batch account importer.
 * Supports:
 *   1. Bare `hatch_sess` token string
 *   2. HTTP Cookie header (`Cookie: hatch_sess=...; datr=...`)
 *   3. Cookie-Editor JSON array (`[{"name":"hatch_sess","value":"...","domain":".muse.ai"}]`)
 *   4. Key-value JSON object (`{"hatch_sess":"..."}` or `{"cookies":{...}}`)
 *   5. Netscape cookies.txt (including `#HttpOnly_.muse.ai`)
 *   6. Batch multi-account import (JSON array, CSV/TSV, or pipe-separated lines)
 */
import crypto from 'node:crypto';

const MAX_COOKIE_BYTES = 64 * 1024;
const CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

export function isAllowedMuseDomain(domain) {
  if (!domain) return true;
  const d = String(domain).trim().toLowerCase().replace(/^\./, '');
  return d === 'muse.ai' || d.endsWith('.muse.ai');
}

function parseExpiry(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  let ms;
  if (n > 1e15) {
    // Chromium 1601 epoch microseconds
    ms = Math.floor(n / 1000 - 11644473600 * 1000);
  } else if (n > 1e12) {
    ms = Math.floor(n);
  } else {
    ms = Math.floor(n * 1000);
  }
  if (ms < Date.UTC(2020, 0, 1) || ms > Date.UTC(2100, 0, 1)) return null;
  return new Date(ms).toISOString();
}

function cleanPair(rawName, rawVal) {
  const name = String(rawName ?? '').trim();
  const value = String(rawVal ?? '').trim();
  if (!name || !value) throw new Error('Cookie 字段名或值为空');
  if (/[\r\n;=]/.test(name) || CTRL_RE.test(name)) {
    throw new Error(`Cookie 字段名包含非法字符: ${name.slice(0, 32)}`);
  }
  if (/[\r\n]/.test(value) || CTRL_RE.test(value)) {
    throw new Error(`Cookie 字段 ${name} 的值包含非法控制字符`);
  }
  return [name, value];
}

function finalizePairs(pairs, expiresAt = null) {
  const map = new Map();
  for (const [k, v] of pairs) {
    const [name, value] = cleanPair(k, v);
    const prev = map.get(name);
    if (name === 'hatch_sess' && prev !== undefined && prev !== value) {
      throw new Error('检测到多个冲突的 hatch_sess，请一次只粘贴单个账号的 Cookie');
    }
    map.set(name, value);
  }
  const sess = map.get('hatch_sess');
  if (!sess) {
    throw new Error('未找到有效的 hatch_sess 登录 Cookie（仅支持 muse.ai 域）');
  }
  const cookieNames = [...map.keys()];
  const header = cookieNames.map((k) => `${k}=${map.get(k)}`).join('; ');
  // Hash only hatch_sess so duplicate accounts are caught regardless of extra cookies
  const hash = crypto.createHash('sha256').update(`hatch_sess=${sess}`).digest('hex').slice(0, 32);
  return { header, hash, expiresAt, cookieNames };
}

export function normalizeMuseCookies(rawInput) {
  if (typeof rawInput !== 'string') throw new Error('Cookie 内容不能为空');
  if (Buffer.byteLength(rawInput, 'utf8') > MAX_COOKIE_BYTES) {
    throw new Error('单条 Cookie 内容超出 64 KiB 限制');
  }
  let text = rawInput.replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('Cookie 内容不能为空');
  if (/^cookie\s*:/i.test(text)) {
    text = text.replace(/^cookie\s*:/i, '').trim();
  }
  if (!text) throw new Error('Cookie 内容不能为空');

  // 1. JSON array (Cookie-Editor) or JSON object
  if (text.startsWith('[') || text.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('JSON 格式 Cookie 解析失败');
    }
    if (Array.isArray(parsed)) {
      const pairs = [];
      let expiresAt = null;
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        if ('domain' in item && item.domain && !isAllowedMuseDomain(item.domain)) continue;
        if (!item.name || item.value === undefined || item.value === null) continue;
        pairs.push([item.name, String(item.value)]);
        if (String(item.name).trim() === 'hatch_sess') {
          expiresAt = parseExpiry(item.expirationDate ?? item.expires ?? item.expiry) ?? expiresAt;
        }
      }
      return finalizePairs(pairs, expiresAt);
    }
    if (parsed && typeof parsed === 'object') {
      const src =
        parsed.cookies && typeof parsed.cookies === 'object' && !Array.isArray(parsed.cookies)
          ? parsed.cookies
          : parsed;
      const pairs = [];
      for (const [k, v] of Object.entries(src)) {
        if (v === null || v === undefined || typeof v === 'object') continue;
        pairs.push([k, String(v)]);
      }
      return finalizePairs(pairs, null);
    }
  }

  // 2. Netscape cookies.txt
  const lines = text.split(/\r?\n/);
  const jarPairs = [];
  let isJar = false;
  let jarExpires = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/^#HttpOnly_/i, '').trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split('\t');
    if (cols.length >= 7) {
      isJar = true;
      if (isAllowedMuseDomain(cols[0])) {
        jarPairs.push([cols[5], cols[6]]);
        if (cols[5].trim() === 'hatch_sess') {
          jarExpires = parseExpiry(cols[4]) ?? jarExpires;
        }
      }
    }
  }
  if (isJar) {
    return finalizePairs(jarPairs, jarExpires);
  }

  // 3. Header string (`hatch_sess=...; datr=...`) or bare `hatch_sess` token
  const singleLine = text.replace(/\r?\n/g, ' ').trim();
  if (!singleLine.includes('=')) {
    // Bare hatch_sess token
    if (singleLine.length < 16 || /\s/.test(singleLine)) {
      throw new Error('无法识别的 Cookie 格式（请粘贴包含 hatch_sess 的 Cookie 字符串或 JSON）');
    }
    return finalizePairs([['hatch_sess', singleLine]], null);
  }

  const pairs = [];
  for (const seg of singleLine.split(';')) {
    const part = seg.trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k && v) pairs.push([k, v]);
  }
  return finalizePairs(pairs, null);
}

/**
 * Parse a batch import payload for importing 10–50+ Muse accounts at once.
 * Accepted formats:
 *   A. JSON array: `[{"name":"Muse-01","cookie":"hatch_sess=...","proxy":"socks5://...","group":"A","notes":"..."}]`
 *   B. Line-oriented text (one account per line):
 *      - `name | cookie | proxy | group`
 *      - `name ---- cookie ---- proxy`
 *      - `cookie` (auto-named Muse-01, Muse-02, ...)
 */
export function parseBatchAccounts(rawText, { defaultGroup = '默认分组', startIndex = 1 } = {}) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
  if (!text) return { entries: [], errors: ['导入内容为空'] };

  const entries = [];
  const errors = [];

  // Format A: JSON array of account objects (not a Cookie-Editor single-account array)
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr) && arr.length > 0 && arr.some((x) => x && ('cookie' in x || 'cookies' in x || 'hatch_sess' in x))) {
        arr.forEach((row, idx) => {
          try {
            const cookieRaw =
              typeof row.cookie === 'string'
                ? row.cookie
                : typeof row.cookies === 'string'
                  ? row.cookies
                  : row.cookies
                    ? JSON.stringify(row.cookies)
                    : row.hatch_sess
                      ? `hatch_sess=${row.hatch_sess}`
                      : '';
            const norm = normalizeMuseCookies(cookieRaw);
            entries.push({
              name: String(row.name || row.label || `Muse-${String(startIndex + idx).padStart(2, '0')}`).trim(),
              group_name: String(row.group || row.group_name || defaultGroup).trim() || defaultGroup,
              proxy: row.proxy ? String(row.proxy).trim() : null,
              notes: row.notes ? String(row.notes).trim() : '',
              email: row.email ? String(row.email).trim() : null,
              cookie: norm,
            });
          } catch (err) {
            errors.push(`第 ${idx + 1} 条: ${err.message}`);
          }
        });
        return { entries, errors };
      }
    } catch {
      // Fall through to line-based parser
    }
  }

  // Format A-2: Multi-line structured account blocks (e.g. "## 424. user@example.com\n状态 : ...\nCookie : hatch_sess=...")
  const hasBlockCookieLines = /^\s*cookie\s*[:：]/im.test(text) && (text.includes('## ') || /\n\s*\n/.test(text));
  if (hasBlockCookieLines) {
    const blocks = [];
    let current = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (/^##\s+/.test(trimmed)) {
        if (current.length) blocks.push(current);
        current = [trimmed];
      } else if (!trimmed) {
        if (current.some((l) => /^\s*cookie\s*[:：]/i.test(l))) {
          blocks.push(current);
          current = [];
        }
      } else {
        current.push(trimmed);
      }
    }
    if (current.length) blocks.push(current);

    let seq = startIndex;
    blocks.forEach((blk, bIdx) => {
      const cookieLine = blk.find((l) => /^\s*cookie\s*[:：]/i.test(l));
      if (!cookieLine) return; // Skip non-account header/footer blocks cleanly
      const headerLine = blk.find((l) => /^##\s+/.test(l)) || '';
      const proxyLine = blk.find((l) => /^\s*(proxy|代理)\s*[:：]/i.test(l)) || '';
      const statusLine = blk.find((l) => /^\s*(状态|status)\s*[:：]/i.test(l)) || '';
      const pickupLine = blk.find((l) => /^\s*(取件链接|收件链接|邮箱链接|pickup|inbox)\s*[:：]/i.test(l)) || '';

      let origNum = '';
      let emailNote = '';
      if (headerLine) {
        const cleanHead = headerLine.replace(/^##\s+/, '').trim();
        const m = cleanHead.match(/^(\d+)\s*[.、:：\-\s]\s*(.+)$/);
        if (m) {
          origNum = `#${m[1]}`;
          const rest = m[2].trim();
          if (rest.includes('@')) emailNote = rest;
        } else if (cleanHead.includes('@')) {
          emailNote = cleanHead;
        }
      }
      // Clean consecutive numeric naming (01, 02, 03, ...) for effortless management
      const name = String(seq).padStart(2, '0');

      const rawCookie = cookieLine.replace(/^\s*cookie\s*[:：]\s*/i, '').trim();
      const proxyVal = proxyLine ? proxyLine.replace(/^\s*(proxy|代理)\s*[:：]\s*/i, '').trim() : null;
      const statusVal = statusLine ? statusLine.replace(/^\s*(状态|status)\s*[:：]\s*/i, '').trim() : '';
      const rawPickup = pickupLine ? pickupLine.replace(/^\s*(取件链接|收件链接|邮箱链接|pickup|inbox)\s*[:：]\s*/i, '').trim() : '';
      const pickupUrl = /^https?:\/\//i.test(rawPickup) ? rawPickup : null;
      const notes = [origNum, emailNote, statusVal ? `原状态: ${statusVal}` : ''].filter(Boolean).join(' · ');

      try {
        const norm = normalizeMuseCookies(rawCookie);
        entries.push({
          name,
          group_name: defaultGroup,
          proxy: proxyVal || null,
          notes,
          email: emailNote || null,
          pickupUrl,
          cookie: norm,
        });
        seq += 1;
      } catch (err) {
        errors.push(`第 ${bIdx + 1} 块 (${name}): ${err.message}`);
      }
    });

    if (entries.length > 0 || errors.length > 0) {
      return { entries, errors };
    }
  }

  // Format B: Line-by-line
  const lines = text.split(/\r?\n/);
  let seq = startIndex;
  lines.forEach((rawLine, lineIdx) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;

    let name = '';
    let cookieRaw = '';
    let proxy = null;
    let group = defaultGroup;
    let notes = '';

    let parts = null;
    if (line.includes('----')) {
      parts = line.split('----').map((s) => s.trim());
    } else if (line.includes('|')) {
      parts = line.split('|').map((s) => s.trim());
    } else if (line.includes('\t')) {
      parts = line.split('\t').map((s) => s.trim());
    }

    if (parts && parts.length >= 2) {
      // Detect which column holds the cookie vs proxy vs name
      const proxyIdx = parts.findIndex((p) => /^(https?|socks5h?):\/\//i.test(p));
      const cookieIdx = parts.findIndex((p, i) => i !== proxyIdx && (p.includes('hatch_sess') || p.includes(';') || p.startsWith('{') || p.startsWith('[')));

      if (cookieIdx >= 0) {
        cookieRaw = parts[cookieIdx];
        if (proxyIdx >= 0) proxy = parts[proxyIdx];
        const rest = parts.filter((_, i) => i !== cookieIdx && i !== proxyIdx && _.length > 0);
        if (rest[0]) name = rest[0];
        if (rest[1]) group = rest[1];
        if (rest[2]) notes = rest[2];
      } else {
        // Fallback positional: name | cookie | proxy | group
        [name, cookieRaw, proxy, group] = [
          parts[0] || '',
          parts[1] || '',
          parts[2] || null,
          parts[3] || defaultGroup,
        ];
      }
    } else {
      cookieRaw = line;
    }

    if (!name) {
      name = String(seq).padStart(2, '0');
    }

    try {
      const norm = normalizeMuseCookies(cookieRaw);
      entries.push({
        name,
        group_name: group || defaultGroup,
        proxy: proxy || null,
        notes,
        cookie: norm,
      });
      seq += 1;
    } catch (err) {
      errors.push(`第 ${lineIdx + 1} 行: ${err.message}`);
    }
  });

  return { entries, errors };
}
