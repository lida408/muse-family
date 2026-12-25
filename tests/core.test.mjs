import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Vault, buildIsolatedWorkerEnv, safeEqual } from '../server/vault.mjs';
import { normalizeMuseCookies, parseBatchAccounts } from '../server/cookies.mjs';
import { normalizeProxyUrl, detectIpConflicts, interleaveProxiesByRegion, inferLocaleForAccount } from '../server/proxy.mjs';
import { Store } from '../server/db.mjs';
import { renderPrompt, extractJsonObject } from '../server/dispatcher.mjs';
import { createMuseHubApp } from '../server/index.mjs';

test('Vault AES-256-GCM encrypts/decrypts and isolates worker env', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-vault-'));
  try {
    const vault = new Vault(dir, { useKeychain: false }).init();
    assert.equal(vault.keySource, 'keyfile-0600');
    const secret = 'hatch_sess=secret_token_1234567890; datr=abc';
    const enc = vault.encrypt(secret);
    assert.ok(enc.startsWith('v1:'));
    assert.ok(!enc.includes('secret_token'));
    assert.equal(vault.decrypt(enc), secret);

    const directEnv = buildIsolatedWorkerEnv(null);
    assert.equal(directEnv.MUSEHUB_PROXY_MODE, 'direct');
    assert.equal(directEnv.HTTPS_PROXY, '');

    const proxyEnv = buildIsolatedWorkerEnv('socks5h://u:p@1.2.3.4:1080');
    assert.equal(proxyEnv.MUSEHUB_PROXY_MODE, 'custom');
    assert.equal(proxyEnv.HTTPS_PROXY, 'socks5h://u:p@1.2.3.4:1080');
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Cookie parser supports all 5 single formats and multi-account batch import', () => {
  // 1. Bare token
  const c1 = normalizeMuseCookies('abcdef1234567890abcdef');
  assert.equal(c1.header, 'hatch_sess=abcdef1234567890abcdef');

  // 2. Cookie header
  const c2 = normalizeMuseCookies('Cookie: hatch_sess=tok_header_123; datr=xyz');
  assert.equal(c2.header, 'hatch_sess=tok_header_123; datr=xyz');

  // 3. Cookie-Editor JSON array (filters non-muse domains)
  const c3 = normalizeMuseCookies(
    JSON.stringify([
      { name: 'other', value: 'x', domain: '.google.com' },
      { name: 'hatch_sess', value: 'tok_json_arr', domain: '.muse.ai', expirationDate: 1900000000 },
    ])
  );
  assert.equal(c3.header, 'hatch_sess=tok_json_arr');
  assert.ok(c3.cookieNames.includes('hatch_sess'));
  assert.ok(!c3.cookieNames.includes('other'));
  assert.ok(c3.expiresAt?.startsWith('2030-'));

  // 4. Netscape cookies.txt
  const jar = '#HttpOnly_.muse.ai\tTRUE\t/\tTRUE\t1900000000\thatch_sess\ttok_jar_99\n.other.com\tTRUE\t/\tTRUE\t1900000000\tfoo\tbar';
  const c4 = normalizeMuseCookies(jar);
  assert.equal(c4.header, 'hatch_sess=tok_jar_99');

  // 5. Batch multi-account import
  const batchText = [
    'Muse-A | hatch_sess=sess_aaa_11111111 | socks5://u:p@10.0.0.1:1080 | 创作组',
    'Muse-B ---- hatch_sess=sess_bbb_22222222 ---- http://10.0.0.2:8080',
    'hatch_sess=sess_ccc_33333333',
  ].join('\n');
  const parsed = parseBatchAccounts(batchText, { defaultGroup: '测试组', startIndex: 1 });
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.length, 3);
  assert.equal(parsed.entries[0].name, 'Muse-A');
  assert.equal(parsed.entries[0].proxy, 'socks5://u:p@10.0.0.1:1080');
  assert.equal(parsed.entries[0].group_name, '创作组');
  assert.equal(parsed.entries[1].name, 'Muse-B');
  assert.equal(parsed.entries[2].name, '03');

  // 6. Multi-line structured block export (## N. email / 状态 / 取件链接 / Cookie)
  const blockText = [
    '## 424. alice@example.com',
    '状态       : 已就绪',
    '取件链接   : https://example.com/pickup?k=secret',
    'Cookie     : hatch_sess=block_tok_424_abcdef',
    '',
    '## 425. bob@example.com',
    '状态       : 已就绪',
    '取件链接   : https://example.com/pickup?k=secret2',
    'Cookie     : hatch_sess=block_tok_425_ghijkl',
  ].join('\n');
  const parsedBlocks = parseBatchAccounts(blockText, { defaultGroup: '新批次', startIndex: 1 });
  assert.equal(parsedBlocks.errors.length, 0);
  assert.equal(parsedBlocks.entries.length, 2);
  assert.equal(parsedBlocks.entries[0].name, '01');
  assert.equal(parsedBlocks.entries[0].cookie.header, 'hatch_sess=block_tok_424_abcdef');
  assert.ok(!parsedBlocks.entries[0].notes.includes('pickup'), 'Should not copy sensitive pickup link into notes');
  assert.equal(parsedBlocks.entries[1].name, '02');
});

test('Fail-closed proxy test: unreachable proxy NEVER falls back to direct local IP', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-fc-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });
  try {
    await assert.rejects(
      () => app.pool.testProxy('http://127.0.0.1:1'),
      (err) => {
        assert.ok(err instanceof Error);
        return true;
      }
    );
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Proxy normalizer upgrades socks5 to socks5h, masks credentials, and flags same-IP conflicts', () => {
  const p = normalizeProxyUrl('socks5://alice:s3cr3t@1.2.3.4:1080');
  assert.equal(p.url, 'socks5h://alice:s3cr3t@1.2.3.4:1080');
  assert.equal(p.masked, 'socks5h://alice:****@1.2.3.4:1080');
  assert.ok(!p.masked.includes('s3cr3t'));

  // 2 accounts on same exit IP -> gentle info (not high-severity banner)
  const twoSame = detectIpConflicts([
    { id: 'a1', name: 'M1', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://1.1.1.1:1080', exit_ip: '203.0.113.5' },
    { id: 'a2', name: 'M2', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://2.2.2.2:1080', exit_ip: '203.0.113.5' },
  ]);
  assert.equal(twoSame.conflicts[0].severity, 'info');
  assert.equal(twoSame.conflictedAccountIds.length, 0);

  // 3+ accounts on same exit IP -> high-severity warning
  const threeSame = detectIpConflicts([
    { id: 'a1', name: 'M1', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://1.1.1.1:1080', exit_ip: '203.0.113.5' },
    { id: 'a2', name: 'M2', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://2.2.2.2:1080', exit_ip: '203.0.113.5' },
    { id: 'a3', name: 'M3', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://3.3.3.3:1080', exit_ip: '203.0.113.5' },
    { id: 'a4', name: 'M4', enabled: true, proxy_mode: 'custom', proxy_masked: 'socks5h://4.4.4.4:1080', exit_ip: '203.0.113.9' },
  ]);
  assert.equal(threeSame.conflicts[0].type, 'same_exit_ip');
  assert.equal(threeSame.conflicts[0].severity, 'high');
  assert.deepEqual(threeSame.conflictedAccountIds.sort(), ['a1', 'a2', 'a3']);

  // Interleave proxies across regions (non-HK & lowest multiplier first)
  const interleaved = interleaveProxiesByRegion([
    { id: '1', label: 'Z11 香港 | 0.6x' },
    { id: '2', label: 'Z34 日本 | 3x' },
    { id: '3', label: 'Z31 日本 | 0.6x' },
    { id: '4', label: 'Z41 美国 | 0.6x' },
    { id: '5', label: 'Z51 新加坡 | 0.6x' },
  ]);
  assert.deepEqual(interleaved.map((x) => x.id), ['4', '3', '5', '2', '1']);
});

test('End-to-end local HTTP server: auth gate, encrypted DB, batch import, dry-run dispatch, and Python worker ping', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-e2e-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();

  try {
    // 1. Unauthorized API call rejected
    const unauth = await fetch(`${base}/api/accounts`);
    assert.equal(unauth.status, 401);

    // 2. Authorized batch import of 3 accounts with distinct proxies
    const impResp = await fetch(`${base}/api/accounts/batch-import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: [
          'Alpha | hatch_sess=alpha_1111111111111111 | socks5://127.0.0.1:10801 | A组',
          'Beta | hatch_sess=beta_2222222222222222 | socks5://127.0.0.1:10802 | A组',
          'Gamma | hatch_sess=gamma_3333333333333333 | socks5://127.0.0.1:10803 | B组',
        ].join('\n'),
      }),
    });
    assert.equal(impResp.status, 200);
    const impData = await impResp.json();
    assert.equal(impData.created.length, 3);

    // Verify raw SQLite DB does NOT contain plaintext cookies
    const rawDbBytes = fs.readFileSync(path.join(tmpDir, 'muse_hub.db'));
    assert.ok(!rawDbBytes.includes(Buffer.from('alpha_1111111111111111')));

    // 3. Dry-run shard dispatch across all 3 isolated accounts
    const dryResp = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'shard',
        prompt_template: '分析主题 #{{index}}: {{item}}',
        items: ['任务1', '任务2', '任务3', '任务4'],
        dry_run: true,
      }),
    });
    assert.equal(dryResp.status, 200);
    const dryData = await dryResp.json();
    assert.equal(dryData.plannedCount, 4);
    assert.equal(dryData.plannedTasks[0].prompt, '分析主题 #1: 任务1');

    // 4. Verify isolated Python sidecar processes spawn cleanly with distinct PIDs and proxy modes!
    const accA = app.store.getAccountRuntime(impData.created[0].id);
    const accB = app.store.getAccountRuntime(impData.created[1].id);
    const [pingA, pingB] = await Promise.all([
      app.pool.callAccount(accA, 'ping', {}, { timeoutMs: 15_000 }),
      app.pool.callAccount(accB, 'ping', {}, { timeoutMs: 15_000 }),
    ]);
    assert.equal(pingA.pong, true);
    assert.equal(pingB.pong, true);
    assert.notEqual(pingA.pid, pingB.pid, 'Two accounts MUST run in strictly separate OS processes!');
    assert.equal(pingA.proxy_mode, 'custom');
    assert.equal(pingB.proxy_mode, 'custom');
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Prompt renderer handles templates and plain prefixes', () => {
  assert.equal(renderPrompt('写文案：{{item}} (第{{index}}条)', '耳机', 2), '写文案：耳机 (第3条)');
  assert.equal(renderPrompt('总结以下内容', '文本A', 0), '总结以下内容\n\n文本A');
});

test('Reserve pool (.txt import, refresh, hot-swap) & 100% history preservation on account removal', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-reserve-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  try {
    // 1. Add 1 pool proxy & 1 active member bound to it
    const pxRes = await fetch(`${base}/api/proxies`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ label: 'US-01', url: 'http://127.0.0.1:17901' }),
    });
    const px = (await pxRes.json()).created[0];

    const actRes = await fetch(`${base}/api/accounts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: '01',
        group_name: '批量军团',
        cookie: 'hatch_sess=active_cookie_token_001',
        proxy_mode: 'pool',
        proxy_id: px.id,
      }),
    });
    const activeAcc = (await actRes.json()).account;
    assert.equal(activeAcc.pool_role, 'active');
    assert.equal(activeAcc.enabled, true);

    // 2. Import 2 reserve accounts via structured .txt blocks
    const txtPayload = `## 1. backup1@example.com\n状态 : 正常\nCookie : hatch_sess=reserve_cookie_001\n\n## 2. backup2@example.com\n状态 : 正常\nCookie : hatch_sess=reserve_cookie_002`;
    const impRes = await fetch(`${base}/api/accounts/batch-import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: txtPayload, pool_role: 'reserve', update_existing: true }),
    });
    const impData = await impRes.json();
    assert.equal(impData.created.length, 2);
    assert.equal(impData.created[0].pool_role, 'reserve');
    assert.equal(impData.created[0].enabled, false);
    assert.equal(impData.created[0].proxy_mode, 'direct');

    // 3. Re-import updated .txt with same email + new Cookie -> updates in place without creating duplicates!
    const refreshedTxt = `## 1. backup1@example.com\n状态 : 已更新\nCookie : hatch_sess=reserve_cookie_001_fresh`;
    const updRes = await fetch(`${base}/api/accounts/batch-import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: refreshedTxt, pool_role: 'reserve', update_existing: true }),
    });
    const updData = await updRes.json();
    assert.equal(updData.created.length, 0);
    assert.equal(updData.updated.length, 1);
    assert.equal(updData.updated[0].id, impData.created[0].id);

    // 4. Dry-run dispatch ONLY targets active fleet (1), NEVER reserve accounts!
    const dryRes = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'broadcast', prompt_template: 'hello', dry_run: true }),
    });
    const dry = await dryRes.json();
    assert.equal(dry.plannedCount, 1);
    assert.equal(dry.targetAccounts[0].id, activeAcc.id);

    // 5. Record completed batch task + 1-on-1 chat message for activeAcc
    const batch = app.store.createBatch({
      title: '测试成果保留',
      mode: 'broadcast',
      promptTemplate: '生成脚本',
      items: [],
      targetAccountIds: [activeAcc.id],
    });
    const task = app.store.createTask({
      batchId: batch.id,
      accountId: activeAcc.id,
      accountName: activeAcc.name,
      itemIndex: 0,
      itemText: activeAcc.name,
      prompt: '生成脚本',
    });
    app.store.updateTask(task.id, { status: 'completed', reply_text: '重要成片与文案结果' });
    app.store.addMessage({ accountId: activeAcc.id, role: 'assistant', text: '重要单聊记录' });

    // 6. Hot-swap activeAcc with reserve -> proxy port transfers cleanly!
    const swapRes = await fetch(`${base}/api/accounts/${activeAcc.id}/replace-with-reserve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const swap = await swapRes.json();
    assert.equal(swap.ok, true);
    assert.equal(swap.retired.pool_role, 'reserve');
    assert.equal(swap.retired.proxy_mode, 'direct');
    assert.equal(swap.promoted.pool_role, 'active');
    assert.equal(swap.promoted.proxy_id, px.id);
    assert.equal(swap.promoted.group_name, '批量军团');

    // 7. Even if the broken account is HARD-DELETED, tasks & chat messages remain 100% intact!
    const delRes = await fetch(`${base}/api/accounts/${activeAcc.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 200);
    const savedBatch = app.store.getBatch(batch.id);
    assert.equal(savedBatch.tasks.length, 1);
    assert.equal(savedBatch.tasks[0].account_name, '01');
    assert.equal(savedBatch.tasks[0].reply_text, '重要成片与文案结果');
    const savedMsgs = app.store.listMessages(activeAcc.id, '', 50);
    assert.equal(savedMsgs.length, 1);
    assert.equal(savedMsgs[0].text, '重要单聊记录');

    // 8. Verify multi-turn timeline, native choices persistence, and single-task cancel endpoint
    const b2 = app.store.createBatch({
      title: '多轮控场测试',
      mode: 'broadcast',
      promptTemplate: '请给方案',
      items: [],
      targetAccountIds: [swap.promoted.id],
    });
    const t2 = app.store.createTask({
      batchId: b2.id,
      accountId: swap.promoted.id,
      accountName: swap.promoted.name,
      itemIndex: 0,
      itemText: swap.promoted.name,
      prompt: '请给方案',
    });
    app.store.updateTask(t2.id, {
      status: 'completed',
      reply_text: '请选择方向：',
      choices: [{ id: 'w1', options: ['方案A', '方案B'], selected: null }],
      turns: [
        { role: 'user', text: '请给方案' },
        { role: 'assistant', text: '请选择方向：', choices: [{ id: 'w1', options: ['方案A', '方案B'], selected: null }] },
      ],
      last_seq: 12,
      has_secure_input: true,
    });
    const fetchedT2 = app.store.getTask(t2.id);
    assert.equal(fetchedT2.choices.length, 1);
    assert.deepEqual(fetchedT2.choices[0].options, ['方案A', '方案B']);
    assert.equal(fetchedT2.turns.length, 2);
    assert.equal(fetchedT2.last_seq, 12);
    assert.equal(fetchedT2.has_secure_input, true);

    const cancelRes = await fetch(`${base}/api/tasks/${t2.id}/cancel`, { method: 'POST', headers });
    assert.equal(cancelRes.status, 200);
    const cancelData = await cancelRes.json();
    assert.equal(cancelData.task.status, 'cancelled');

    // 9. Encrypted Prefill Vault + seeded community presets + task star & starred-only MD export
    const pfCreate = await fetch(`${base}/api/prefills`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        label: 'CapCut 主号',
        domain_pattern: 'capcut.com',
        username: 'creator@example.com',
        password: 'SuperSecretPassword999!',
      }),
    });
    assert.equal(pfCreate.status, 201);
    const pf = (await pfCreate.json()).prefill;
    assert.equal(pf.domain_pattern, 'capcut.com');
    assert.equal(pf.has_password, true);
    assert.ok(!JSON.stringify(pf).includes('SuperSecretPassword999!'), 'Password must NEVER leak in list/create response');

    const rawBytes2 = fs.readFileSync(path.join(tmpDir, 'muse_hub.db'));
    assert.ok(!rawBytes2.includes(Buffer.from('SuperSecretPassword999!')), 'Prefill password MUST be encrypted in SQLite');

    const pfReveal = await fetch(`${base}/api/prefills/${pf.id}/reveal`, { method: 'POST', headers });
    const revealed = (await pfReveal.json()).prefill;
    assert.equal(revealed.username, 'creator@example.com');
    assert.equal(revealed.password, 'SuperSecretPassword999!');

    const preList = await fetch(`${base}/api/presets`, { headers }).then((r) => r.json());
    assert.ok(preList.prompt_presets.length >= 9, 'Default community & quick-reply presets should auto-seed');

    const starRes = await fetch(`${base}/api/tasks/${t2.id}/star`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ starred: true }),
    });
    assert.equal((await starRes.json()).task.starred, true);
    const starredMd = await fetch(`${base}/api/batches/${b2.id}/export?format=md&starred=1`, { headers }).then((r) => r.text());
    assert.ok(starredMd.includes('⭐ 已采纳精华'));
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Captain Mode: JSON extraction, dry-run exclusion of Captain, awaiting_confirm approval, auto-review followup, auto-star & MD report', async () => {
  // 1. Robust JSON extraction across raw JSON, fenced JSON, and prose-wrapped JSON
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('好的，计划如下：\n```json\n{"strategy":"ok","assignments":[{"member":"01"}]}\n```\n祝顺利'), {
    strategy: 'ok',
    assignments: [{ member: '01' }],
  });
  assert.deepEqual(
    extractJsonObject('说明 {非json} 正文 {"review_note":"通过","followups":[]} 结尾', ['followups']),
    { review_note: '通过', followups: [] }
  );

  // 2. Full 4-stage Captain orchestration with mocked worker pool (zero network calls)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-captain-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  try {
    const captain = app.store.createAccount({ name: 'Captain', group_name: '我的主力', cookieHeader: 'hatch_sess=cap_tok_11111111' });
    const m1 = app.store.createAccount({ name: '01', group_name: '批量军团', cookieHeader: 'hatch_sess=m1_tok_111111111' });
    const m2 = app.store.createAccount({ name: '02', group_name: '批量军团', cookieHeader: 'hatch_sess=m2_tok_222222222' });

    // Dry run must default captain to Captain and exclude Captain from squad
    const dryRes = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'captain',
        prompt_template: '给每位队员分配唯一代号并测试汇报',
        account_ids: [captain.id, m1.id, m2.id],
        dry_run: true,
      }),
    });
    assert.equal(dryRes.status, 200);
    const dry = await dryRes.json();
    assert.equal(dry.captain.name, 'Captain');
    assert.deepEqual(dry.squad.map((s) => s.name), ['01', '02']);

    // Mock WorkerPool.callAccount for deterministic 4-stage Captain loop
    let capTurn = 0;
    const m2Calls = [];
    app.pool.callAccount = async (runtime, method, params) => {
      assert.equal(method, 'chat.send');
      if (runtime.id === captain.id) {
        capTurn += 1;
        if (capTurn === 1) {
          return {
            session_id: 'cap_sess_001',
            reply_text: '```json\n' + JSON.stringify({
              strategy: '由队长统一分配无碰撞前缀 miumiu-01 / miumiu-02',
              naming_rule: 'miumiu-<两位数编号>',
              assignments: [
                { member: '01', role: 'miumiu-01', prompt: '你的专属代号是 miumiu-01，直接确认完成。' },
                { member: '02', role: 'miumiu-02', prompt: '你的专属代号是 miumiu-02，直接确认完成。' },
              ],
            }) + '\n```',
          };
        }
        if (capTurn === 2) {
          return {
            session_id: 'cap_sess_001',
            reply_text: JSON.stringify({
              review_note: '01 号已完成，02 号反问了确认，由队长直接代拍板纠偏',
              followups: [
                { member: '02', reason: '反问需拍板', prompt: '确认使用 miumiu-02，直接执行并回复完成。' },
              ],
            }),
          };
        }
        return {
          session_id: 'cap_sess_001',
          reply_text: JSON.stringify({
            verdict: '全员通过验收',
            report_markdown: '### 总报告\n- 01 号：miumiu-01 一次通过\n- 02 号：经队长纠偏后完成',
            rankings: [
              { member: '01', score: 98, note: '一次直出完美', adopt: true },
              { member: '02', score: 86, note: '纠偏后达标', adopt: false },
            ],
          }),
        };
      }
      if (runtime.id === m1.id) {
        return { session_id: 'm1_sess', reply_text: '已完成，专属代号 miumiu-01 已落盘。' };
      }
      if (runtime.id === m2.id) {
        m2Calls.push(params.prompt);
        if (m2Calls.length === 1) {
          return { session_id: 'm2_sess', reply_text: '请问是否确认使用 miumiu-02？' };
        }
        return { session_id: 'm2_sess', reply_text: '收到队长拍板，miumiu-02 已正式完成！' };
      }
      throw new Error('Unexpected account');
    };

    // Start Captain batch with confirm_plan=true so we verify the approval gate too
    const createRes = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'captain',
        prompt_template: '统筹唯一代号并让全员完成登记',
        captain_account_id: captain.id,
        captain_max_rounds: 1,
        captain_confirm_plan: true,
        account_ids: [m1.id, m2.id],
      }),
    });
    assert.equal(createRes.status, 201);
    const { batch: created } = await createRes.json();
    await app.dispatcher.waitForBatch(created.id, 10_000);

    const waiting = app.store.getBatch(created.id);
    assert.equal(waiting.captain_state.phase, 'awaiting_confirm');
    assert.equal(waiting.captain_state.plan.length, 2);
    assert.equal(waiting.captain_state.naming_rule, 'miumiu-<两位数编号>');

    // Approve Captain plan -> executes squad -> auto-reviews & auto-follows-up 02 -> ranks & stars 01
    const approveRes = await fetch(`${base}/api/batches/${created.id}/captain/approve`, { method: 'POST', headers });
    assert.equal(approveRes.status, 200);
    await app.dispatcher.waitForBatch(created.id, 10_000);

    const done = app.store.getBatch(created.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.captain_state.phase, 'completed');
    assert.equal(done.captain_state.verdict, '全员通过验收');
    assert.equal(done.captain_state.review_log.length, 1);
    assert.equal(done.captain_state.review_log[0].actions.length, 1);
    assert.equal(done.captain_state.review_log[0].actions[0].member, '02');
    assert.equal(m2Calls.length, 2, 'Captain must auto-followup 02 in its existing session');

    const t1 = done.tasks.find((t) => t.account_name === '01');
    const t2 = done.tasks.find((t) => t.account_name === '02');
    assert.equal(t1.starred, true, 'Captain-adopted top member should be auto-starred');
    assert.equal(t2.starred, false);
    assert.ok(t2.reply_text.includes('miumiu-02 已正式完成'));

    // Exported Markdown must include Captain Synthesis Report & Leaderboard
    const md = await fetch(`${base}/api/batches/${created.id}/export?format=md`, { headers }).then((r) => r.text());
    assert.ok(md.includes('🎖 队长总汇报'));
    assert.ok(md.includes('🏆 队长评分榜'));
    assert.ok(md.includes('全员通过验收'));

    // 3. Anti-risk circuit breaker: checkpoint_required accounts are excluded from dispatch and bulk-demoted cleanly
    app.store.updateAccount(m2.id, { status: 'checkpoint_required', status_detail: 'Meta 安全复核' });
    const dryCb = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'broadcast', prompt_template: 'ping', dry_run: true }),
    }).then((r) => r.json());
    assert.ok(!dryCb.targetAccounts.some((a) => a.id === m2.id), 'checkpoint_required account must be excluded by circuit breaker');

    const bulkRes = await fetch(`${base}/api/accounts/bulk-demote-flagged`, { method: 'POST', headers }).then((r) => r.json());
    assert.equal(bulkRes.ok, true);
    assert.equal(bulkRes.count, 1);
    assert.equal(app.store.getAccountPublic(m2.id).pool_role, 'reserve');

    // 4. Timezone & Language alignment inference for isolated Chrome
    assert.deepEqual(inferLocaleForAccount({ exit_region: 'US Los Angeles' }), { timezone: 'America/Los_Angeles', lang: 'en-US' });
    assert.deepEqual(inferLocaleForAccount({ exit_region: 'GB London' }), { timezone: 'Europe/London', lang: 'en-GB' });
    assert.deepEqual(inferLocaleForAccount({ proxy_masked: '[Clash:17909] Z31 日本 | 0.6x' }), { timezone: 'Asia/Tokyo', lang: 'ja-JP' });
    assert.deepEqual(inferLocaleForAccount({ exit_timezone: 'America/New_York', exit_region: 'US New York' }), { timezone: 'America/New_York', lang: 'en-US' });

    // 5. Max Concurrency gate: strictly bounds simultaneous running tasks to <= maxConcurrency
    let activeNow = 0;
    let peakActive = 0;
    await app.dispatcher._runWithConcurrency([1, 2, 3, 4, 5], 2, async () => {
      activeNow += 1;
      peakActive = Math.max(peakActive, activeNow);
      await new Promise((r) => setTimeout(r, 15));
      activeNow -= 1;
    });
    assert.equal(peakActive, 2, 'Peak concurrency must not exceed maxConcurrency=2');

    // 6. Proxy purity & timezone metadata persistence
    const px = app.store.createProxy({ label: 'ISP-US-1', url: 'socks5h://127.0.0.1:1080', url_masked: 'socks5h://127.0.0.1:1080', protocol: 'socks5h' });
    app.store.updateProxyHealth(px.id, {
      status: 'ok',
      exit_ip: '203.0.113.42',
      exit_region: 'US Los Angeles',
      exit_timezone: 'America/Los_Angeles',
      ip_type: 'residential',
      isp_org: 'AS7922 Comcast Cable',
      risk_score: 0,
      latency_ms: 120,
    });
    const fetchedPx = app.store.listProxies().find((x) => x.id === px.id);
    assert.equal(fetchedPx.ip_type, 'residential');
    assert.equal(fetchedPx.exit_timezone, 'America/Los_Angeles');
    assert.equal(fetchedPx.isp_org, 'AS7922 Comcast Cable');
    assert.equal(fetchedPx.risk_score, 0);

    // 7. Encrypted pickup_url import & revive-info decryption (never stored plaintext in DB or list API)
    const blockTxt = '## 501. revive-me@example.com\n状态 : 已就绪\n取件链接 : https://inbox.example.com/pickup?tok=SecretPickup999\nCookie : hatch_sess=revive_cookie_501_xyz';
    const impRev = await fetch(`${base}/api/accounts/batch-import`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: blockTxt, pool_role: 'active' }),
    }).then((r) => r.json());
    const revAcc = impRev.created[0];
    assert.equal(revAcc.muse_email, 'revive-me@example.com');
    assert.equal(revAcc.has_pickup_url, true);
    assert.ok(!JSON.stringify(revAcc).includes('SecretPickup999'), 'pickup_url must NEVER leak in list/import response');
    const rawDb = fs.readFileSync(path.join(tmpDir, 'muse_hub.db'));
    assert.ok(!rawDb.includes(Buffer.from('SecretPickup999')), 'pickup_url MUST be AES-256-GCM encrypted in SQLite');

    const revInfo = await fetch(`${base}/api/accounts/${revAcc.id}/revive-info`, { method: 'POST', headers }).then((r) => r.json());
    assert.equal(revInfo.account.email, 'revive-me@example.com');
    assert.equal(revInfo.account.pickup_url, 'https://inbox.example.com/pickup?tok=SecretPickup999');
    assert.ok(revInfo.account.locale?.timezone);

    // 8. Captain Round-2 Takeover on an existing normal broadcast batch
    const normalBatch = app.store.createBatch({
      title: '普通第一轮群发',
      mode: 'broadcast',
      promptTemplate: '给方案',
      items: [],
      targetAccountIds: [m1.id],
    });
    const normalTask = app.store.createTask({
      batchId: normalBatch.id,
      accountId: m1.id,
      accountName: '01',
      itemIndex: 0,
      itemText: '01',
      prompt: '给方案',
    });
    app.store.updateTask(normalTask.id, { status: 'completed', session_id: 'm1_sess', reply_text: '方案一已就绪' });
    app.store.syncBatchCounters(normalBatch.id);

    let takeoverCalls = 0;
    app.pool.callAccount = async () => {
      takeoverCalls += 1;
      if (takeoverCalls === 1) return { session_id: 'cap_takeover_1', reply_text: JSON.stringify({ review_note: '01 达标', followups: [] }) };
      return { session_id: 'cap_takeover_1', reply_text: JSON.stringify({ verdict: '接管验收通过', report_markdown: '### 接管总报告', rankings: [{ member: '01', score: 94, note: '棒', adopt: true }] }) };
    };
    const tkRes = await fetch(`${base}/api/batches/${normalBatch.id}/captain/takeover`, { method: 'POST', headers, body: JSON.stringify({ max_rounds: 1 }) });
    assert.equal(tkRes.status, 200);
    await app.dispatcher.waitForBatch(normalBatch.id, 10_000);
    const taken = app.store.getBatch(normalBatch.id);
    assert.equal(taken.captain_state.phase, 'completed');
    assert.equal(taken.captain_state.verdict, '接管验收通过');
    assert.equal(taken.tasks[0].starred, true);
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
