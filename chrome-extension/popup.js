const urlEl = document.getElementById('url');
const tokenEl = document.getElementById('token');
const nameEl = document.getElementById('name');
const statusEl = document.getElementById('status');
const btn = document.getElementById('btn');

chrome.storage.local.get(['musehub_url', 'musehub_token'], (res) => {
  if (res.musehub_url) urlEl.value = res.musehub_url;
  if (res.musehub_token) tokenEl.value = res.musehub_token;
});

btn.addEventListener('click', async () => {
  const baseUrl = urlEl.value.trim().replace(/\/$/, '');
  const token = tokenEl.value.trim();
  const name = nameEl.value.trim();

  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl)) {
    statusEl.style.color = '#f87171';
    statusEl.textContent = '安全限制：仅允许推送到本机 127.0.0.1 / localhost';
    return;
  }
  if (!token) {
    statusEl.style.color = '#f87171';
    statusEl.textContent = '请先填入本机 MuseHub 的 API Token';
    return;
  }

  chrome.storage.local.set({ musehub_url: baseUrl, musehub_token: token });
  statusEl.style.color = '#93c5fd';
  statusEl.textContent = '正在读取 muse.ai 登录 Cookie...';

  try {
    const cookies = await chrome.cookies.getAll({ domain: 'muse.ai' });
    const hasSess = cookies.some((c) => c.name === 'hatch_sess' && c.value);
    if (!hasSess) {
      throw new Error('未检测到 hatch_sess，请先在当前浏览器窗口登录 https://muse.ai/');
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

    statusEl.style.color = '#4ade80';
    statusEl.textContent = `${data.action === 'updated' ? '已刷新' : '已导入'}账号「${data.account.name}」(${cookies.length} 条 Cookie)`;
    nameEl.value = '';
  } catch (err) {
    statusEl.style.color = '#f87171';
    statusEl.textContent = `导入失败：${err.message}`;
  }
});
