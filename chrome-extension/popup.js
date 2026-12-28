const urlEl = document.getElementById('url');
const tokenEl = document.getElementById('token');
const nameEl = document.getElementById('name');
const statusEl = document.getElementById('status');
const btn = document.getElementById('btn');
const langBtn = document.getElementById('btn-lang');

const COPY = {
  en: {
    title: 'MuseFamily Session Bridge',
    url: 'Local Studio URL (127.0.0.1 only)',
    token: 'Local API Token (Network & Settings → Security & MCP)',
    name: 'Agent Alias (optional, e.g. Agent-01 / Primary)',
    namePh: 'Auto-numbered if left blank',
    btn: 'Sync Session to MuseFamily',
    errLoopback: 'Security guard: destination must be local http://127.0.0.1',
    errToken: 'Please paste your local MuseFamily API Token first',
    reading: 'Reading local muse.ai session cookies…',
    errNoSess: 'No active hatch_sess cookie found — please sign in at https://muse.ai/ first',
    updated: 'Refreshed',
    created: 'Synced',
    okMsg: (act, name, n) => `${act} agent "${name}" (${n} cookies synced locally)`,
    failPrefix: 'Sync failed: ',
  },
  zh: {
    title: '缪缪世家 · 会话桥接',
    url: '本机工坊地址（仅限 127.0.0.1）',
    token: '本机 API Token（在「网络与设置 → 安全 & MCP」复制）',
    name: '智能体昵称（可选，如：01 / 主力号）',
    namePh: '留空则自动顺延编号',
    btn: '同步当前会话到「缪缪世家」',
    errLoopback: '安全限制：仅允许推送到本机 http://127.0.0.1',
    errToken: '请先填入本机 API Token',
    reading: '正在读取当前浏览器 muse.ai 会话…',
    errNoSess: '未检测到 hatch_sess 登录态，请先在当前浏览器登录 https://muse.ai/',
    updated: '已刷新',
    created: '已同步',
    okMsg: (act, name, n) => `${act}智能体「${name}」（本机同步 ${n} 项会话凭证）`,
    failPrefix: '同步失败：',
  },
};

let lang = String(navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';

function applyPopupLang() {
  const c = COPY[lang] || COPY.en;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.getElementById('lbl-title').textContent = c.title;
  document.getElementById('lbl-url').textContent = c.url;
  document.getElementById('lbl-token').textContent = c.token;
  document.getElementById('lbl-name').textContent = c.name;
  nameEl.placeholder = c.namePh;
  btn.textContent = c.btn;
  langBtn.textContent = lang === 'en' ? 'EN · 中文' : '中文 · EN';
}

applyPopupLang();

chrome.storage.local.get(['musehub_url', 'musehub_token', 'musehub_lang'], (res) => {
  if (res.musehub_url) urlEl.value = res.musehub_url;
  if (res.musehub_token) tokenEl.value = res.musehub_token;
  if (res.musehub_lang === 'en' || res.musehub_lang === 'zh') {
    lang = res.musehub_lang;
    applyPopupLang();
  }
});

langBtn.addEventListener('click', () => {
  lang = lang === 'en' ? 'zh' : 'en';
  chrome.storage.local.set({ musehub_lang: lang });
  statusEl.textContent = '';
  applyPopupLang();
});

btn.addEventListener('click', async () => {
  const c = COPY[lang] || COPY.en;
  const baseUrl = urlEl.value.trim().replace(/\/$/, '');
  const token = tokenEl.value.trim();
  const name = nameEl.value.trim();

  if (!/^http:\/\/127\.0\.0\.1(:\d+)?$/i.test(baseUrl)) {
    statusEl.style.color = '#B91C1C';
    statusEl.textContent = c.errLoopback;
    return;
  }
  if (!token) {
    statusEl.style.color = '#B91C1C';
    statusEl.textContent = c.errToken;
    return;
  }

  statusEl.style.color = '#54514A';
  statusEl.textContent = c.reading;

  try {
    const cookies = await chrome.cookies.getAll({ domain: 'muse.ai' });
    const hasSess = cookies.some((ck) => ck.name === 'hatch_sess' && ck.value);
    if (!hasSess) {
      throw new Error(c.errNoSess);
    }

    const resp = await fetch(`${baseUrl}/api/accounts/import-cookie-ext`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ name, cookies }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);

    chrome.storage.local.set({ musehub_url: baseUrl, musehub_token: token, musehub_lang: lang });
    statusEl.style.color = '#2B6B4F';
    const act = data.action === 'updated' ? c.updated : c.created;
    statusEl.textContent = c.okMsg(act, data.account.name, cookies.length);
    nameEl.value = '';
  } catch (err) {
    statusEl.style.color = '#B91C1C';
    statusEl.textContent = `${c.failPrefix}${err.message}`;
  }
});
