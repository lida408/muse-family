import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Vault, buildIsolatedWorkerEnv, safeEqual } from '../server/vault.mjs';
import { normalizeMuseCookies, parseBatchAccounts } from '../server/cookies.mjs';
import { normalizeProxyUrl, detectIpConflicts, interleaveProxiesByRegion, inferLocaleForAccount } from '../server/proxy.mjs';
import { Store } from '../server/db.mjs';
import { renderPrompt, extractJsonObject } from '../server/dispatcher.mjs';
import { resolvePythonBinary } from '../server/worker-pool.mjs';
import { findMihomoBinary } from '../server/clash-router.mjs';
import { parseCliArgs } from '../bin/muse-family.mjs';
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
        assert.equal(err.code, 'PROXY_ERROR', `Expected PROXY_ERROR (not spawn/env error), got ${err.code}: ${err.message}`);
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

test('v1.0.1 Security & Reliability regressions: fail-closed proxy deletion, empty target guard, path traversal, exact email match, HTTP Host/CORS/media headers, Vault key-loss guard, shard/retry/captain fixes, and README MCP parity', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-reg-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  try {
    // 1. Deleting a bound pool proxy MUST NOT revert the account to direct mode (Fail-Closed)
    const px = app.store.createProxy({
      label: 'US-Res-1',
      url: 'socks5h://127.0.0.1:17901',
      url_masked: 'socks5h://127.0.0.1:17901',
      protocol: 'socks5h',
    });
    const a1 = app.store.createAccount({
      name: '1',
      museEmail: 'user1@example.com',
      notes: 'backup contact: user10@example.com',
      cookieHeader: 'hatch_sess=tok_a1_secret_999',
      cookieHash: 'hash_a1',
      proxyMode: 'pool',
      proxyId: px.id,
    });
    const a10 = app.store.createAccount({
      name: '10',
      museEmail: 'user10@example.com',
      cookieHeader: 'hatch_sess=tok_a10_secret_888',
      cookieHash: 'hash_a10',
      proxyMode: 'direct',
    });
    assert.equal(app.store.deleteProxy(px.id), true);
    const afterDel = app.store.getAccountPublic(a1.id);
    assert.equal(afterDel.proxy_mode, 'pool', 'Account must stay in pool mode, NEVER flip to direct');
    assert.equal(afterDel.proxy_id, null);
    assert.equal(afterDel.proxy_missing, true);
    assert.equal(afterDel.status, 'proxy_error');
    assert.throws(() => app.store.getAccountRuntime(a1.id), /Fail-Closed/);

    // Verify zero plaintext cookies across SQLite main file AND WAL/SHM files
    for (const f of fs.readdirSync(tmpDir)) {
      if (f.startsWith('muse_hub.db')) {
        const bytes = fs.readFileSync(path.join(tmpDir, f));
        assert.ok(!bytes.includes(Buffer.from('tok_a1_secret_999')), `Plaintext secret leaked in ${f}`);
        assert.ok(!bytes.includes(Buffer.from('tok_a10_secret_888')), `Plaintext secret leaked in ${f}`);
      }
    }

    // 2. Exact email match MUST ignore substring matches in another account's notes
    const matched10 = app.store.findAccountByEmail('user10@example.com');
    assert.equal(matched10?.id, a10.id, 'Must match exact muse_email, NOT a1 notes containing user10@example.com');

    // Re-bind a1 to a valid proxy for remaining tests
    const px2 = app.store.createProxy({
      label: 'US-Res-2',
      url: 'socks5h://127.0.0.1:17902',
      url_masked: 'socks5h://127.0.0.1:17902',
      protocol: 'socks5h',
    });
    app.store.updateAccount(a1.id, { proxyMode: 'pool', proxyId: px2.id, status: 'online' });

    // 3. Explicit empty account_ids: [] MUST be rejected (never silently fan out to all accounts)
    const emptyBroadcast = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'broadcast', prompt_template: 'hello', account_ids: [] }),
    });
    assert.equal(emptyBroadcast.status, 400);
    const emptyCaptain = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode: 'captain', prompt_template: 'goal', captain_account_id: a1.id, account_ids: [] }),
    });
    assert.equal(emptyCaptain.status, 400);
    assert.equal(app.store.listBatches().length, 0);

    // 4. Batch DELETE rejects malformed/traversal IDs (%2e%2e) and never deletes outside media dir
    const sentinelFile = path.join(tmpDir, 'sentinel.txt');
    fs.writeFileSync(sentinelFile, 'keep-me');
    const badDel = await fetch(`${base}/api/batches/..%2f..`, { method: 'DELETE', headers });
    assert.equal(badDel.status, 400);
    assert.ok(fs.existsSync(sentinelFile));
    const missingDel = await fetch(`${base}/api/batches/bat_0000000000000000`, { method: 'DELETE', headers });
    assert.equal(missingDel.status, 404);

    // 5. Host / Cross-Origin / Scoped Extension CORS & Safe Media Serving (no active HTML/SVG inline execution)
    const badOrigin = await fetch(`${base}/api/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(badOrigin.status, 403);
    const extRoot = await fetch(`${base}/`, { headers: { Origin: 'chrome-extension://abcdefg' } });
    assert.equal(extRoot.headers.get('access-control-allow-origin'), null, 'Static HTML must NOT grant CORS to extensions');
    const extImportOpt = await fetch(`${base}/api/accounts/import-cookie-ext`, {
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://abcdefg' },
    });
    assert.equal(extImportOpt.status, 204);
    assert.equal(extImportOpt.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefg');

    const htmlMediaDir = path.join(tmpDir, 'media', 'bat_test1234', 'tsk_test1234');
    fs.mkdirSync(htmlMediaDir, { recursive: true });
    fs.writeFileSync(path.join(htmlMediaDir, 'poc.html'), '<script>alert(1)</script>');
    const mediaResp = await fetch(`${base}/api/media/bat_test1234/tsk_test1234/poc.html`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(mediaResp.status, 200);
    assert.equal(mediaResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(mediaResp.headers.get('content-type'), 'application/octet-stream');
    assert.match(mediaResp.headers.get('content-disposition') || '', /attachment/);

    // 6. Shard batch with account meltdown MUST NOT leave stuck queued tasks (never hangs in running)
    app.pool.callAccount = async () => {
      throw Object.assign(new Error('Checkpoint triggered'), { code: 'CHECKPOINT_REQUIRED' });
    };
    const shardBatch = app.dispatcher.submit({
      title: '熔断不卡死测试',
      mode: 'shard',
      promptTemplate: '处理 {{item}}',
      items: ['item-1', 'item-2', 'item-3'],
      accountIds: [a1.id],
    });
    await app.dispatcher.waitForBatch(shardBatch.id, 10_000);
    const doneShard = app.store.getBatch(shardBatch.id);
    assert.equal(doneShard.status, 'failed');
    assert.ok(doneShard.tasks.every((t) => t.status === 'failed'), 'All leftover shard tasks must terminate cleanly');

    // 7. Captain planning receives attachments AND matches "10" vs "1" without substring collision
    app.store.updateAccount(a1.id, { status: 'online' });
    const a11 = app.store.createAccount({
      name: '11',
      cookieHeader: 'hatch_sess=tok_a11_secret',
      cookieHash: 'hash_a11',
      proxyMode: 'direct',
    });
    let captainPlanAttachments = null;
    let captainCalls = 0;
    app.pool.callAccount = async (rt, method, params) => {
      if (rt.id === a11.id) {
        captainCalls += 1;
        if (captainCalls === 1) {
          captainPlanAttachments = params.attachments;
          return {
            session_id: 'cap_s1',
            reply_text: JSON.stringify({
              strategy: '分工测试',
              naming_rule: '无',
              assignments: [
                { member: '1', role: '一号', prompt: '做一号任务' },
                { member: '10', role: '十号', prompt: '做十号任务' },
              ],
            }),
          };
        }
        return {
          session_id: 'cap_s1',
          reply_text: JSON.stringify({
            verdict: '完成',
            report_markdown: 'ok',
            rankings: [
              { member: '10', score: 98, note: '十号最好', adopt: true },
              { member: '1', score: 70, note: '一号次之', adopt: 'false' },
            ],
          }),
        };
      }
      return { session_id: `sess_${rt.name}`, reply_text: `done by ${rt.name}`, media: [] };
    };
    const capBatch = app.dispatcher.submit({
      title: '队长附件与精确编号测试',
      mode: 'captain',
      promptTemplate: '',
      captainAccountId: a11.id,
      accountIds: [a1.id, a10.id],
      captainMaxRounds: 0,
      attachments: [{ filename: 'brief.txt', data_base64: Buffer.from('hello').toString('base64') }],
    });
    await app.dispatcher.waitForBatch(capBatch.id, 10_000);
    assert.equal(Array.isArray(captainPlanAttachments) && captainPlanAttachments.length, 1, 'Captain planning must receive uploaded attachments');
    const capDone = app.store.getBatch(capBatch.id);
    const task1 = capDone.tasks.find((t) => t.account_name === '1');
    const task10 = capDone.tasks.find((t) => t.account_name === '10');
    assert.equal(task10.starred, true, 'Member 10 must be starred');
    assert.equal(task1.starred, false, 'String "false" must NOT adopt member 1, and "10" must NOT collide with "1"');

    // 8. listMessages returns newest 100 messages in chronological order
    for (let i = 1; i <= 105; i += 1) {
      app.store.addMessage({ accountId: a10.id, sessionId: 'long_s', role: 'user', text: `msg-${i}` });
    }
    const recentMsgs = app.store.listMessages(a10.id, 'long_s', 100);
    assert.equal(recentMsgs.length, 100);
    assert.equal(recentMsgs[0].text, 'msg-6');
    assert.equal(recentMsgs[99].text, 'msg-105');

    // 8b. Destroyed IsolatedWorker MUST NEVER resurrect queued calls
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const freshPool = new (app.pool.constructor)(repoRoot);
    try {
      const rt10 = app.store.getAccountRuntime(a10.id);
      const w = freshPool._getAccountWorker(rt10);
      w.kill();
      await assert.rejects(() => w.call('ping', {}), (err) => err.code === 'WORKER_DESTROYED');
      assert.equal(w.proc, null, 'Killed worker must never spawn a new process');
    } finally {
      freshPool.shutdown();
    }

    // 9. Vault refuses to overwrite / generate fresh key when muse_hub.db already exists
    const keyFile = path.join(tmpDir, '.vault.key');
    const backupKey = fs.readFileSync(keyFile);
    fs.unlinkSync(keyFile);
    try {
      assert.throws(() => new Vault(tmpDir, { useKeychain: false }).init(), /已中止启动以防覆盖旧密钥/);
    } finally {
      fs.writeFileSync(keyFile, backupKey, { mode: 0o600 });
    }

    // 10. README MCP env vars & tool names match server/mcp-server.mjs
    const readmeEn = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const readmeZh = fs.readFileSync(path.join(repoRoot, 'README_ZH.md'), 'utf8');
    assert.ok(readmeEn.includes('MUSEHUB_URL') && readmeEn.includes('MUSEHUB_TOKEN'));
    assert.ok(readmeZh.includes('MUSEHUB_URL') && readmeZh.includes('MUSEHUB_TOKEN'));
    assert.ok(!readmeEn.includes('MUSE_HUB_TOKEN') && !readmeZh.includes('MUSE_HUB_TOKEN'));
    assert.ok(readmeEn.includes('muse_check_account') && readmeEn.includes('muse_dispatch_task'));
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v1.1.0 Cross-platform Python/Mihomo resolution, MIT relicensing, npx CLI parser & MCP Registry server.json', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  // 1. MIT License, package.json (v1.1.0, public, bin, pyyaml>=6.0), and server.json
  const licenseTxt = fs.readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8');
  assert.ok(licenseTxt.includes('MIT License'));
  assert.ok(licenseTxt.includes('Copyright (c) 2026 MuseFamily Contributors'));

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.1.0');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.private, undefined, 'package.json must NOT be private so npx install works');
  assert.equal(pkg.bin['muse-family'], './bin/muse-family.mjs');
  assert.equal(pkg.bin['musefleet-mcp'], './server/mcp-server.mjs');
  assert.ok(pkg.scripts['setup:python'].includes('pyyaml>=6.0'));
  assert.ok(pkg.scripts['setup:python'].includes('muse-cli>=0.3.34,<0.5.0'));

  const srvManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'server.json'), 'utf8'));
  assert.equal(srvManifest.name, 'io.github.lida408/muse-family');
  assert.equal(srvManifest.version, '1.1.0');
  assert.equal(srvManifest.license, 'MIT');
  assert.equal(srvManifest.packages[0].transport.type, 'stdio');

  // 2. CLI arg parser (`muse-family`, `muse-family start --port 4500`, `muse-family mcp`, `--help`)
  assert.deepEqual(parseCliArgs([]), {
    command: 'start',
    port: null,
    help: false,
    version: false,
    skipSetup: false,
    extraArgs: [],
  });
  assert.equal(parseCliArgs(['start', '--port', '4567']).port, 4567);
  assert.equal(parseCliArgs(['--port=4888']).port, 4888);
  assert.equal(parseCliArgs(['mcp']).command, 'mcp');
  assert.equal(parseCliArgs(['--help']).help, true);

  // 3. Cross-platform .venv Python binary resolution (win32 vs darwin/linux + fallback)
  const winVenv = resolvePythonBinary('C:\\MuseFamily', {
    platform: 'win32',
    env: { PATH: 'C:\\Python312' },
    existsSync: (p) => p === 'C:\\MuseFamily\\.venv\\Scripts\\python.exe',
  });
  assert.equal(winVenv, 'C:\\MuseFamily\\.venv\\Scripts\\python.exe');

  const winFallback = resolvePythonBinary('C:\\MuseFamily', {
    platform: 'win32',
    env: { PATH: 'C:\\Windows\\System32;C:\\Python312' },
    existsSync: (p) => p === 'C:\\Python312\\python.exe',
  });
  assert.equal(winFallback, 'C:\\Python312\\python.exe');

  const winBareFallback = resolvePythonBinary('C:\\MuseFamily', {
    platform: 'win32',
    env: { PATH: '' },
    existsSync: () => false,
  });
  assert.equal(winBareFallback, 'python');

  const posixVenv = resolvePythonBinary('/opt/muse-family', {
    platform: 'linux',
    env: { PATH: '/usr/bin' },
    existsSync: (p) => p === '/opt/muse-family/.venv/bin/python',
  });
  assert.equal(posixVenv, '/opt/muse-family/.venv/bin/python');

  const posixFallback = resolvePythonBinary('/opt/muse-family', {
    platform: 'linux',
    env: { PATH: '' },
    existsSync: () => false,
  });
  assert.equal(posixFallback, 'python3');

  // 4. Cross-platform Mihomo binary discovery (known dirs + PATH across macOS, Linux, Windows)
  const winMihomo = findMihomoBinary({
    platform: 'win32',
    env: { PATH: 'C:\\Tools\\bin;D:\\Mihomo', LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local' },
    existsSync: (p) => p === 'D:\\Mihomo\\mihomo.exe',
  });
  assert.equal(winMihomo, 'D:\\Mihomo\\mihomo.exe');

  const linuxMihomo = findMihomoBinary({
    platform: 'linux',
    env: { PATH: '/home/dev/.local/bin:/usr/bin' },
    existsSync: (p) => p === '/home/dev/.local/bin/verge-mihomo',
  });
  assert.equal(linuxMihomo, '/home/dev/.local/bin/verge-mihomo');
});

test('v1.1.0 0-Account Live 5-Agent Sandbox Demo (POST /api/demo/run), /api/clash/profiles PyYAML check & POST /api/accounts/detect-local', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-demo-'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-home-'));
  const app = createMuseHubApp({
    dataDir: tmpDir,
    port: 0,
    useKeychain: false,
    detectLocalEnv: { HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: fakeHome, LOCALAPPDATA: fakeHome, XDG_CONFIG_HOME: fakeHome },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  try {
    // 0. Verify 0 accounts exist in SQLite!
    assert.equal(app.store.listAccounts().length, 0);

    // 1. Track SSE phase transitions on EventHub during 0-account 5-agent demo
    const observedPhases = [];
    let batchUpdatedEvents = 0;
    let taskUpdatedEvents = 0;
    const origEmit = app.events.emit.bind(app.events);
    app.events.emit = (evName, payload) => {
      if (evName === 'batch_updated' && payload?.batch?.captain_state?.phase) {
        batchUpdatedEvents += 1;
        const ph = payload.batch.captain_state.phase;
        if (observedPhases[observedPhases.length - 1] !== ph) observedPhases.push(ph);
      }
      if (evName === 'task_updated') {
        taskUpdatedEvents += 1;
      }
      return origEmit(evName, payload);
    };

    const demoRes = await fetch(`${base}/api/demo/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        preset: 'saas',
        lang: 'en',
        duration_ms: 260,
      }),
    });
    assert.equal(demoRes.status, 200);
    const demoBody = await demoRes.json();
    assert.equal(demoBody.ok, true);
    assert.equal(demoBody.demo, true);
    assert.ok(demoBody.batch_id.startsWith('bat_'));
    assert.equal(app.store.listAccounts().length, 0, 'Demo must run with 0 accounts in SQLite');

    const completedDemo = await app.dispatcher.waitForBatch(demoBody.batch_id, 10_000);
    assert.equal(completedDemo.status, 'completed');
    assert.equal(completedDemo.mode, 'captain');
    assert.equal(completedDemo.total_tasks, 5);
    assert.equal(completedDemo.completed_tasks, 5);
    assert.deepEqual(
      completedDemo.tasks.map((t) => t.account_name),
      ['Nova-Arch', 'Nova-Build', 'Nova-Audit', 'Nova-Growth', 'Nova-QA']
    );
    assert.ok(completedDemo.tasks.every((t) => t.reply_text.length > 150), 'All 5 demo agents must deliver rich Markdown');
    assert.deepEqual(
      completedDemo.captain_state.rankings.map((r) => r.score),
      [97, 94, 92, 90, 89]
    );
    const winner = completedDemo.tasks.find((t) => t.account_name === 'Nova-Arch');
    assert.equal(winner.starred, true, 'Top-ranked Nova-Arch (97) must be starred');
    assert.ok(completedDemo.captain_state.report_markdown.includes('Executive Synthesis'));
    assert.deepEqual(observedPhases, ['planning', 'executing', 'reviewing', 'synthesizing', 'completed']);
    assert.ok(batchUpdatedEvents >= 5);
    assert.ok(taskUpdatedEvents >= 10);

    // Also verify Chinese localized demo (`lang: 'zh'`)
    const zhDemo = await fetch(`${base}/api/demo/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ preset: 'growth', lang: 'zh', duration_ms: 200 }),
    }).then((r) => r.json());
    const doneZh = await app.dispatcher.waitForBatch(zhDemo.batch_id, 10_000);
    assert.equal(doneZh.status, 'completed');
    assert.ok(doneZh.captain_state.report_markdown.includes('执行摘要'));

    // 2. Verify GET /api/clash/profiles succeeds cleanly with PyYAML installed in .venv
    const clashRes = await fetch(`${base}/api/clash/profiles`, { headers });
    assert.equal(clashRes.status, 200);
    const clashJson = await clashRes.json();
    assert.ok(Array.isArray(clashJson.profiles), 'Expected profiles array from clash_profiles.py');
    assert.equal(typeof clashJson.clash.available, 'boolean');

    // 3. POST /api/accounts/detect-local when no browser has a muse.ai session -> clean 0 import
    const emptyDetect = await fetch(`${base}/api/accounts/detect-local`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skip_health_check: true }),
    }).then((r) => r.json());
    assert.equal(emptyDetect.ok, true);
    assert.equal(emptyDetect.imported, 0);
    assert.equal(emptyDetect.message, 'No active muse.ai session detected in local browsers');

    // 4. Create a temporary Firefox profile with an active `.muse.ai` hatch_sess cookie and verify auto-detection!
    const ffRoot =
      process.platform === 'darwin'
        ? path.join(fakeHome, 'Library', 'Application Support', 'Firefox', 'Profiles', 'abc123.default-release')
        : path.join(fakeHome, 'mozilla', 'firefox', 'abc123.default-release');
    fs.mkdirSync(ffRoot, { recursive: true });
    const ffCookieDb = new DatabaseSync(path.join(ffRoot, 'cookies.sqlite'));
    ffCookieDb.exec(`
      CREATE TABLE moz_cookies (
        id INTEGER PRIMARY KEY,
        originAttributes TEXT NOT NULL DEFAULT '',
        name TEXT,
        value TEXT,
        host TEXT,
        path TEXT,
        expiry INTEGER,
        isSecure INTEGER
      );
    `);
    const futureSec = Math.floor(Date.now() / 1000) + 86400 * 30;
    ffCookieDb
      .prepare(
        `INSERT INTO moz_cookies(originAttributes, name, value, host, path, expiry, isSecure)
         VALUES('', 'hatch_sess', 'local_detected_browser_sess_987654', '.muse.ai', '/', ?, 1)`
      )
      .run(futureSec);
    ffCookieDb.close();

    const hitDetect = await fetch(`${base}/api/accounts/detect-local`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skip_health_check: true }),
    }).then((r) => r.json());
    assert.equal(hitDetect.ok, true);
    assert.equal(hitDetect.imported, 1);
    assert.equal(hitDetect.created, 1);
    assert.equal(app.store.listAccounts().length, 1);
    const rawBytes = fs.readFileSync(path.join(tmpDir, 'muse_hub.db'));
    assert.ok(!rawBytes.includes(Buffer.from('local_detected_browser_sess_987654')), 'Detected cookie must be encrypted at rest');
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('v1.1.0 1-Account Multi-Role Captain Mode ([Architect], [Builder], [Reviewer]) & >=3 Direct-IP Batch Safety Guard', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musehub-solo-cap-'));
  const app = createMuseHubApp({ dataDir: tmpDir, port: 0, useKeychain: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const token = app.store.getApiToken();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  try {
    const solo = app.store.createAccount({
      name: 'SoloDev',
      group_name: 'Main',
      cookieHeader: 'hatch_sess=solo_account_token_123456',
      proxyMode: 'direct',
    });

    // 1. Dry-run Captain Mode with ONLY 1 account works across omitted, empty [], or [solo.id] account_ids!
    for (const accIds of [undefined, [], [solo.id]]) {
      const dry = await fetch(`${base}/api/batches`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'captain',
          prompt_template: 'Design and verify an authentication microservice',
          ...(accIds !== undefined ? { account_ids: accIds } : {}),
          dry_run: true,
        }),
      }).then((r) => r.json());
      assert.equal(dry.singleAccountMultiRole, true);
      assert.equal(dry.plannedCount, 3);
      assert.deepEqual(
        dry.squad.map((s) => s.name),
        ['[Architect]', '[Builder]', '[Reviewer]']
      );
    }

    // 2. Execute 1-Account Multi-Role Captain batch and verify strictly sequential execution + synthesis
    let activeCalls = 0;
    let peakCalls = 0;
    const seenPrompts = [];
    let callNum = 0;
    app.pool.callAccount = async (runtime, method, params) => {
      assert.equal(runtime.id, solo.id);
      assert.equal(method, 'chat.send');
      activeCalls += 1;
      peakCalls = Math.max(peakCalls, activeCalls);
      await new Promise((r) => setTimeout(r, 15));
      try {
        callNum += 1;
        seenPrompts.push(params.prompt);
        if (callNum === 1) {
          // Captain planning step
          return {
            session_id: 'solo_cap_plan',
            reply_text: JSON.stringify({
              strategy: 'Sequential 3-specialist single-account squad review',
              naming_rule: 'auth.v1',
              assignments: [
                { member: '[Architect]', role: 'System Architect', prompt: '[Architect] Produce auth service architecture blueprint.' },
                { member: '[Builder]', role: 'Core Builder', prompt: '[Builder] Implement JWT + session rotation handler.' },
                { member: '[Reviewer]', role: 'Security Reviewer', prompt: '[Reviewer] Audit token replay and CSRF defenses.' },
              ],
            }),
          };
        }
        if (callNum >= 2 && callNum <= 4) {
          const labels = ['Architecture spec ready', 'Implementation code ready', 'Security audit passed'];
          return {
            session_id: `solo_role_${callNum}`,
            reply_text: labels[callNum - 2],
          };
        }
        // Synthesis step (captainMaxRounds = 0 skips review round straight to synthesis)
        return {
          session_id: 'solo_cap_plan',
          reply_text: JSON.stringify({
            verdict: 'Single-account 3-role review completed',
            report_markdown: '### Multi-Role Synthesis\nAll 3 specialist roles converged cleanly.',
            rankings: [
              { member: '[Architect]', score: 96, note: 'Rock-solid boundaries', adopt: true },
              { member: '[Builder]', score: 93, note: 'Clean implementation', adopt: false },
              { member: '[Reviewer]', score: 91, note: 'Caught replay edge case', adopt: false },
            ],
          }),
        };
      } finally {
        activeCalls -= 1;
      }
    };

    const soloCreate = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'captain',
        prompt_template: 'Design and verify an authentication microservice',
        captain_max_rounds: 0,
      }),
    });
    assert.equal(soloCreate.status, 201);
    const { batch: soloBatch } = await soloCreate.json();
    const soloDone = await app.dispatcher.waitForBatch(soloBatch.id, 10_000);

    assert.equal(peakCalls, 1, '1-Account Multi-Role tasks MUST execute sequentially on the solo account');
    assert.equal(soloDone.status, 'completed');
    assert.equal(soloDone.captain_state.phase, 'completed');
    assert.equal(soloDone.captain_state.single_account_multi_role, true);
    assert.deepEqual(
      soloDone.tasks.map((t) => t.account_name),
      ['[Architect]', '[Builder]', '[Reviewer]']
    );
    assert.ok(soloDone.tasks[0].prompt.includes('[Architect]'));
    assert.ok(soloDone.tasks[1].prompt.includes('[Builder]'));
    assert.ok(soloDone.tasks[2].prompt.includes('[Reviewer]'));
    assert.equal(soloDone.tasks[0].starred, true);
    assert.equal(soloDone.tasks[1].starred, false);

    // 3. Add 2 more direct accounts (total 3 direct accounts) -> safety check blocks broadcast unless allowDirectBatch=true
    const d2 = app.store.createAccount({
      name: 'Direct-2',
      cookieHeader: 'hatch_sess=direct_two_token_222222',
      proxyMode: 'direct',
    });
    const d3 = app.store.createAccount({
      name: 'Direct-3',
      cookieHeader: 'hatch_sess=direct_three_tok_333333',
      proxyMode: 'direct',
    });
    assert.ok(d2.id && d3.id);

    const blockedRes = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'broadcast',
        prompt_template: 'Hello all 3 direct accounts',
      }),
    });
    assert.equal(blockedRes.status, 400);
    const blockedData = await blockedRes.json();
    assert.equal(blockedData.code, 'DIRECT_BATCH_SAFETY_GUARD');
    assert.match(blockedData.error, /Safety Guard/);
    assert.match(blockedData.error, /安全护栏/);

    // Explicit allowDirectBatch: true overrides the guard cleanly
    app.pool.callAccount = async (rt) => ({ session_id: `s_${rt.id}`, reply_text: 'ok' });
    const allowedRes = await fetch(`${base}/api/batches`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'broadcast',
        prompt_template: 'Hello with explicit override',
        allowDirectBatch: true,
      }),
    });
    assert.equal(allowedRes.status, 201);
    const { batch: allowedBatch } = await allowedRes.json();
    await app.dispatcher.waitForBatch(allowedBatch.id, 10_000);
  } finally {
    app.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
