/**
 * SQLite WAL persistence built on Node 26's native `node:sqlite` (zero npm dependencies).
 * All sensitive credentials (Muse cookies, proxy passwords, API token) are stored
 * encrypted via Vault (AES-256-GCM).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateToken } from './vault.mjs';

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(8).toString('hex');
}

export function nowIso() {
  return new Date().toISOString();
}

export class Store {
  constructor(dataDir, vault) {
    this.dataDir = dataDir;
    this.vault = vault;
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dbPath = path.join(dataDir, 'muse_hub.db');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this._migrate();
    this._ensureDefaultSettings();
  }

  _migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS proxies (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        url_enc TEXT NOT NULL,
        url_masked TEXT NOT NULL,
        protocol TEXT NOT NULL,
        exit_ip TEXT,
        exit_region TEXT,
        exit_timezone TEXT,
        ip_type TEXT,
        isp_org TEXT,
        risk_score INTEGER,
        latency_ms INTEGER,
        status TEXT NOT NULL DEFAULT 'untested',
        last_checked_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        group_name TEXT NOT NULL DEFAULT '默认分组',
        tags_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        cookie_enc TEXT,
        cookie_hash TEXT,
        cookie_expires_at TEXT,
        proxy_mode TEXT NOT NULL DEFAULT 'direct',
        proxy_id TEXT REFERENCES proxies(id) ON DELETE SET NULL,
        proxy_enc TEXT,
        proxy_masked TEXT,
        exit_ip TEXT,
        exit_region TEXT,
        exit_timezone TEXT,
        ip_type TEXT,
        isp_org TEXT,
        proxy_latency_ms INTEGER,
        proxy_checked_at TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        status_detail TEXT NOT NULL DEFAULT '',
        vm_id TEXT,
        muse_email TEXT,
        muse_name TEXT,
        pickup_url_enc TEXT,
        quota_json TEXT,
        node_id TEXT NOT NULL,
        active_session_id TEXT,
        pool_role TEXT NOT NULL DEFAULT 'active',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_used_at TEXT,
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS batches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mode TEXT NOT NULL,
        prompt_template TEXT NOT NULL,
        items_json TEXT NOT NULL DEFAULT '[]',
        target_account_ids_json TEXT NOT NULL DEFAULT '[]',
        use_isolated_thread INTEGER NOT NULL DEFAULT 1,
        download_media INTEGER NOT NULL DEFAULT 1,
        wait_seconds INTEGER NOT NULL DEFAULT 240,
        captain_account_id TEXT,
        captain_state_json TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        total_tasks INTEGER NOT NULL DEFAULT 0,
        completed_tasks INTEGER NOT NULL DEFAULT 0,
        failed_tasks INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
        account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
        account_name TEXT NOT NULL DEFAULT '',
        item_index INTEGER NOT NULL DEFAULT 0,
        item_text TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        reply_text TEXT NOT NULL DEFAULT '',
        commentary_json TEXT NOT NULL DEFAULT '[]',
        media_json TEXT NOT NULL DEFAULT '[]',
        choices_json TEXT NOT NULL DEFAULT '[]',
        turns_json TEXT NOT NULL DEFAULT '[]',
        pending_inputs_json TEXT NOT NULL DEFAULT '[]',
        browser_state_json TEXT,
        last_seq INTEGER,
        has_secure_input INTEGER NOT NULL DEFAULT 0,
        starred INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        started_at TEXT,
        finished_at TEXT,
        duration_ms INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        account_name TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL,
        seq INTEGER,
        text TEXT NOT NULL DEFAULT '',
        media_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS prefill_profiles (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        domain_pattern TEXT NOT NULL DEFAULT '',
        username_enc TEXT NOT NULL DEFAULT '',
        username_preview TEXT NOT NULL DEFAULT '',
        password_enc TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS prompt_presets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'dispatch',
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        expect_media INTEGER NOT NULL DEFAULT 0,
        anti_question INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_batch ON tasks(batch_id, item_index);
      CREATE INDEX IF NOT EXISTS idx_tasks_account ON tasks(account_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_messages_acc ON messages(account_id, session_id, created_at);
    `);

    // Safe additive migration: add pool_role, exit_timezone, ip_type, isp_org on accounts & proxies
    const accCols = this.db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
    if (!accCols.includes('pool_role')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN pool_role TEXT NOT NULL DEFAULT 'active';`);
    }
    if (!accCols.includes('exit_timezone')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN exit_timezone TEXT;`);
    }
    if (!accCols.includes('ip_type')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN ip_type TEXT;`);
    }
    if (!accCols.includes('isp_org')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN isp_org TEXT;`);
    }
    if (!accCols.includes('pickup_url_enc')) {
      this.db.exec(`ALTER TABLE accounts ADD COLUMN pickup_url_enc TEXT;`);
    }

    // Safe non-destructive backfill: extract email from notes into muse_email if missing
    const missingEmails = this.db.prepare(`SELECT id, notes FROM accounts WHERE (muse_email IS NULL OR muse_email = '') AND notes LIKE '%@%'`).all();
    const updEmailStmt = this.db.prepare(`UPDATE accounts SET muse_email = ? WHERE id = ?`);
    for (const row of missingEmails) {
      const m = String(row.notes || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      if (m) updEmailStmt.run(m[0], row.id);
    }

    const pxCols = this.db.prepare('PRAGMA table_info(proxies)').all().map((c) => c.name);
    if (!pxCols.includes('exit_timezone')) {
      this.db.exec(`ALTER TABLE proxies ADD COLUMN exit_timezone TEXT;`);
    }
    if (!pxCols.includes('ip_type')) {
      this.db.exec(`ALTER TABLE proxies ADD COLUMN ip_type TEXT;`);
    }
    if (!pxCols.includes('isp_org')) {
      this.db.exec(`ALTER TABLE proxies ADD COLUMN isp_org TEXT;`);
    }
    if (!pxCols.includes('risk_score')) {
      this.db.exec(`ALTER TABLE proxies ADD COLUMN risk_score INTEGER;`);
    }

    // Safe additive migration: add captain_account_id & captain_state_json to batches
    const batchCols = this.db.prepare('PRAGMA table_info(batches)').all().map((c) => c.name);
    if (!batchCols.includes('captain_account_id')) {
      this.db.exec(`ALTER TABLE batches ADD COLUMN captain_account_id TEXT;`);
    }
    if (!batchCols.includes('captain_state_json')) {
      this.db.exec(`ALTER TABLE batches ADD COLUMN captain_state_json TEXT;`);
    }

    // Safe additive migration: add multi-turn timeline, native choices, last_seq, secure_input flag to tasks
    const taskCols = this.db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
    if (!taskCols.includes('choices_json')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN choices_json TEXT NOT NULL DEFAULT '[]';`);
    }
    if (!taskCols.includes('turns_json')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN turns_json TEXT NOT NULL DEFAULT '[]';`);
    }
    if (!taskCols.includes('last_seq')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN last_seq INTEGER;`);
    }
    if (!taskCols.includes('has_secure_input')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN has_secure_input INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!taskCols.includes('pending_inputs_json')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN pending_inputs_json TEXT NOT NULL DEFAULT '[]';`);
    }
    if (!taskCols.includes('browser_state_json')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN browser_state_json TEXT;`);
    }
    if (!taskCols.includes('starred')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!taskCols.includes('resolved_input_ids_json')) {
      this.db.exec(`ALTER TABLE tasks ADD COLUMN resolved_input_ids_json TEXT NOT NULL DEFAULT '[]';`);
    }

    // Safe non-destructive migration: remove ON DELETE CASCADE from legacy messages table
    // so retiring or deleting a broken account NEVER destroys past chat logs or media records.
    const msgMeta = this.db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'`).get();
    if (msgMeta && /ON\s+DELETE\s+CASCADE/i.test(msgMeta.sql || '')) {
      this.db.exec('PRAGMA foreign_keys = OFF;');
      try {
        this.db.exec(`
          BEGIN;
          CREATE TABLE messages_v2 (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL,
            account_name TEXT NOT NULL DEFAULT '',
            session_id TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL,
            seq INTEGER,
            text TEXT NOT NULL DEFAULT '',
            media_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
          );
          INSERT INTO messages_v2(id, account_id, account_name, session_id, role, seq, text, media_json, created_at)
          SELECT m.id, m.account_id, COALESCE(a.name, ''), m.session_id, m.role, m.seq, m.text, m.media_json, m.created_at
          FROM messages m LEFT JOIN accounts a ON a.id = m.account_id;
          DROP TABLE messages;
          ALTER TABLE messages_v2 RENAME TO messages;
          CREATE INDEX IF NOT EXISTS idx_messages_acc ON messages(account_id, session_id, created_at);
          COMMIT;
        `);
      } catch (err) {
        try { this.db.exec('ROLLBACK;'); } catch {}
        throw err;
      } finally {
        this.db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }

  _ensureDefaultSettings() {
    if (!this.getSetting('api_token_enc')) {
      const token = generateToken('mh_');
      this.setSetting('api_token_enc', this.vault.encrypt(token));
    }
    const defaults = {
      same_ip_warning: 'true',
      max_active_workers: '100',
      worker_idle_ttl_sec: '900',
      default_wait_seconds: '240',
      default_isolated_thread: 'true',
    };
    for (const [k, v] of Object.entries(defaults)) {
      if (this.getSetting(k) === null) this.setSetting(k, v);
    }
    this._seedDefaultPresets();
  }

  _seedDefaultPresets() {
    const count = this.db.prepare('SELECT COUNT(*) AS c FROM prompt_presets').get()?.c || 0;
    if (count > 0) return;
    const seeds = [
      {
        kind: 'dispatch',
        title: 'Muse Video 2 导演分镜模板',
        body: '请使用 Muse Video 2 直接生成一段 10 秒电影级短视频（含同步环境音）。\n要求：全程使用正向视觉描述（不要写否定词），人物台词用双引号标出，画面纯净无杂乱文字。\n分镜主题：{{item}}',
        expect_media: 1,
        anti_question: 1,
      },
      {
        kind: 'dispatch',
        title: '批量灌装 Skill / SOP',
        body: '请完整阅读我附带的技能/规范文档（SKILL.md 或 SOP），将其核心流程、输出格式与红线规则整理并写入你的长期记忆与工作区，以后凡涉及该领域任务严格按此标准执行。完成后只需回复「已装入技能」及 3 条核心要点摘要。',
        expect_media: 0,
        anti_question: 1,
      },
      {
        kind: 'dispatch',
        title: '多号并行赛马出方案',
        body: '请针对以下主题产出 1 套高水准差异化创意方案（含 3 秒强钩子、核心结构与落地要点，300 字以内直接交付正文）：\n{{item}}',
        expect_media: 0,
        anti_question: 1,
      },
      {
        kind: 'dispatch',
        title: '静默定时哨兵（每日巡检）',
        body: '请为我创建一个静默定时巡检任务：每天上午 9:00 自动检查「{{item}}」的最新动态或重要变化；仅当发现明显异动/爆款/关键更新时才整理简报汇报给我，无重大变化则保持静默。请直接建好定时任务并确认规则。',
        expect_media: 0,
        anti_question: 1,
      },
      {
        kind: 'dispatch',
        title: 'Spaces 互动工具赛马',
        body: '请直接在你的 Muse Space 中用清晰现代的界面生成一个可交互单页工具/看板（并支持导出独立 HTML），主题：{{item}}。请直接完成初版并汇报核心功能。',
        expect_media: 0,
        anti_question: 1,
      },
      { kind: 'followup', title: '按最优默认直接干，别再反问', body: '不用再确认了，请按你判断最优的专业默认方案直接执行并交付最终成果。', expect_media: 0, anti_question: 0 },
      { kind: 'followup', title: '直接出最终视频 / 成品', body: '方向已确认，请直接调用生成工具产出最终成品（图片/视频/文件），不要再给文字大纲。', expect_media: 1, anti_question: 0 },
      { kind: 'followup', title: '换个更有创意的角度重写', body: '这一版偏常规，请保留核心目标，换一个更有网感和差异化的创意切入点重新交付一版。', expect_media: 0, anti_question: 0 },
      { kind: 'followup', title: '先停手，汇报当前进度', body: '请先暂停当前操作，不要再继续外联或修改，用 3 条要点简明汇报你目前已经完成的部分和产出的文件。', expect_media: 0, anti_question: 0 },
    ];
    const ts = nowIso();
    const stmt = this.db.prepare(
      `INSERT INTO prompt_presets(id, kind, title, body, expect_media, anti_question, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)`
    );
    for (const s of seeds) {
      stmt.run(newId('pre_'), s.kind, s.title, s.body, s.expect_media, s.anti_question, ts);
    }
  }

  getSetting(key) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  }

  setSetting(key, value) {
    this.db
      .prepare(
        `INSERT INTO settings(key, value, updated_at) VALUES(?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, String(value), nowIso());
  }

  getApiToken() {
    const enc = this.getSetting('api_token_enc');
    return enc ? this.vault.decrypt(enc) : null;
  }

  rotateApiToken() {
    const token = generateToken('mh_');
    this.setSetting('api_token_enc', this.vault.encrypt(token));
    return token;
  }

  // ---- Proxies ----

  listProxies() {
    return this.db
      .prepare(
        `SELECT id, label, url_masked, protocol, exit_ip, exit_region, exit_timezone, ip_type, isp_org, risk_score,
                latency_ms, status, last_checked_at, notes, created_at
         FROM proxies ORDER BY created_at DESC`
      )
      .all();
  }

  getProxySecret(id) {
    const row = this.db.prepare('SELECT * FROM proxies WHERE id = ?').get(id);
    if (!row) return null;
    return { ...row, url: this.vault.decrypt(row.url_enc) };
  }

  createProxy({ label, url, url_masked, protocol, notes = '' }) {
    const id = newId('px_');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO proxies(id, label, url_enc, url_masked, protocol, notes, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, label, this.vault.encrypt(url), url_masked, protocol, notes, ts);
    return this.db
      .prepare('SELECT id, label, url_masked, protocol, exit_ip, exit_region, latency_ms, status, last_checked_at, notes, created_at FROM proxies WHERE id = ?')
      .get(id);
  }

  updateProxyHealth(id, { status, exit_ip = null, exit_region = null, exit_timezone = null, ip_type = null, isp_org = null, risk_score = null, latency_ms = null }) {
    this.db
      .prepare(
        `UPDATE proxies SET status = ?, exit_ip = ?, exit_region = ?, exit_timezone = ?, ip_type = ?, isp_org = ?, risk_score = ?, latency_ms = ?, last_checked_at = ?
         WHERE id = ?`
      )
      .run(status, exit_ip, exit_region, exit_timezone, ip_type, isp_org, risk_score, latency_ms, nowIso(), id);
  }

  deleteProxy(id) {
    // Fail-Closed: keep affected accounts in 'pool' mode with proxy_id=NULL so they NEVER silently fall back to direct IP
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE accounts
           SET proxy_id = NULL, proxy_masked = NULL, status = 'proxy_error',
               status_detail = '关联代理节点已被删除，请重新绑定代理（Fail-Closed 已阻止回退直连）',
               exit_ip = NULL, exit_region = NULL, exit_timezone = NULL, ip_type = NULL, isp_org = NULL,
               updated_at = ?
           WHERE proxy_id = ?`
        )
        .run(nowIso(), id);
      const deleted = this.db.prepare('DELETE FROM proxies WHERE id = ?').run(id).changes > 0;
      this.db.exec('COMMIT');
      return deleted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // ---- Accounts ----

  _publicAccount(row) {
    if (!row) return null;
    let effectiveMasked = row.proxy_masked || null;
    let poolPx = null;
    let proxyMissing = false;
    if (row.proxy_mode === 'pool') {
      if (row.proxy_id) {
        poolPx = this.db.prepare('SELECT url_masked, label, exit_timezone, ip_type, isp_org FROM proxies WHERE id = ?').get(row.proxy_id);
      }
      if (poolPx) {
        effectiveMasked = `${poolPx.label} (${poolPx.url_masked})`;
      } else {
        proxyMissing = true;
        effectiveMasked = '代理已失效（已阻断直连）';
      }
    } else if (row.proxy_mode === 'custom' && !row.proxy_enc) {
      proxyMissing = true;
      effectiveMasked = '代理配置缺失（已阻断直连）';
    }
    return {
      id: row.id,
      name: row.name,
      group_name: row.group_name,
      tags: JSON.parse(row.tags_json || '[]'),
      notes: row.notes,
      has_cookie: Boolean(row.cookie_enc),
      cookie_hash: row.cookie_hash,
      cookie_expires_at: row.cookie_expires_at,
      proxy_mode: row.proxy_mode,
      proxy_id: row.proxy_id,
      proxy_masked: effectiveMasked,
      proxy_missing: proxyMissing,
      exit_ip: row.exit_ip,
      exit_region: row.exit_region,
      exit_timezone: row.exit_timezone || poolPx?.exit_timezone || null,
      ip_type: row.ip_type || poolPx?.ip_type || null,
      isp_org: row.isp_org || poolPx?.isp_org || null,
      proxy_latency_ms: row.proxy_latency_ms,
      proxy_checked_at: row.proxy_checked_at,
      status: row.status,
      status_detail: row.status_detail,
      vm_id: row.vm_id,
      muse_email: row.muse_email,
      muse_name: row.muse_name,
      has_pickup_url: Boolean(row.pickup_url_enc),
      quota: row.quota_json ? JSON.parse(row.quota_json) : null,
      active_session_id: row.active_session_id,
      pool_role: row.pool_role || 'active',
      enabled: Boolean(row.enabled),
      last_used_at: row.last_used_at,
      last_checked_at: row.last_checked_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  listAccounts() {
    const rows = this.db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all();
    return rows.map((r) => this._publicAccount(r));
  }

  getAccountPublic(id) {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    return this._publicAccount(row);
  }

  getAccountRuntime(id) {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    if (!row) return null;
    let proxyUrl = null;
    if (row.proxy_mode === 'custom') {
      if (!row.proxy_enc) {
        throw Object.assign(new Error('自定义代理配置缺失，请重新填写代理（Fail-Closed 已阻止回退直连）'), { code: 'PROXY_ERROR' });
      }
      proxyUrl = this.vault.decrypt(row.proxy_enc);
    } else if (row.proxy_mode === 'pool') {
      if (!row.proxy_id) {
        throw Object.assign(new Error('关联的代理池节点已被删除或未绑定，请重新绑定代理（Fail-Closed 已阻止回退直连）'), { code: 'PROXY_ERROR' });
      }
      const px = this.getProxySecret(row.proxy_id);
      if (!px) {
        throw Object.assign(new Error('关联的代理池节点已被删除，请重新绑定代理（Fail-Closed 已阻止回退直连）'), { code: 'PROXY_ERROR' });
      }
      proxyUrl = px.url;
    } else if (row.proxy_mode !== 'direct') {
      throw Object.assign(new Error(`未知的代理模式 ${row.proxy_mode}（Fail-Closed 已阻止回退直连）`), { code: 'PROXY_ERROR' });
    }
    return {
      ...this._publicAccount(row),
      node_id: row.node_id,
      cookie: row.cookie_enc ? this.vault.decrypt(row.cookie_enc) : null,
      pickup_url: row.pickup_url_enc ? this.vault.decrypt(row.pickup_url_enc) : null,
      proxy_url: proxyUrl,
    };
  }

  findAccountByCookieHash(hash) {
    if (!hash) return null;
    const row = this.db.prepare('SELECT * FROM accounts WHERE cookie_hash = ?').get(hash);
    return this._publicAccount(row);
  }

  findAccountByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean || !clean.includes('@')) return null;
    const rows = this.db.prepare('SELECT * FROM accounts WHERE LOWER(TRIM(COALESCE(muse_email, \'\'))) = ?').all(clean);
    if (rows.length !== 1) return null;
    return this._publicAccount(rows[0]);
  }

  createAccount({
    name,
    group_name = '默认分组',
    tags = [],
    notes = '',
    museEmail = null,
    pickupUrl = null,
    cookieHeader = null,
    cookieHash = null,
    cookieExpiresAt = null,
    proxyMode = 'direct',
    proxyId = null,
    proxyUrl = null,
    proxyMasked = null,
    poolRole = 'active',
    enabled = null,
  }) {
    const id = newId('acc_');
    const ts = nowIso();
    const nodeId = crypto.randomBytes(8).toString('hex');
    const role = poolRole === 'reserve' ? 'reserve' : 'active';
    const isEnabled = enabled === null ? (role === 'reserve' ? 0 : 1) : enabled ? 1 : 0;
    this.db
      .prepare(
        `INSERT INTO accounts(
          id, name, group_name, tags_json, notes, muse_email, pickup_url_enc,
          cookie_enc, cookie_hash, cookie_expires_at,
          proxy_mode, proxy_id, proxy_enc, proxy_masked,
          status, status_detail, node_id, pool_role, enabled, created_at, updated_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        name,
        group_name,
        JSON.stringify(tags),
        notes,
        museEmail || null,
        pickupUrl ? this.vault.encrypt(pickupUrl) : null,
        cookieHeader ? this.vault.encrypt(cookieHeader) : null,
        cookieHash,
        cookieExpiresAt,
        proxyMode,
        proxyId,
        proxyUrl ? this.vault.encrypt(proxyUrl) : null,
        proxyMasked,
        cookieHeader ? 'idle' : 'needs_login',
        role === 'reserve'
          ? (cookieHeader ? '预备役待命（不参与正式派单）' : '预备役待登录')
          : (cookieHeader ? '已导入凭据，等待测活' : '尚未登录'),
        nodeId,
        role,
        isEnabled,
        ts,
        ts
      );
    return this.getAccountPublic(id);
  }

  updateAccount(id, patch) {
    const existing = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    if (!existing) return null;

    const fields = [];
    const vals = [];
    const set = (col, val) => {
      fields.push(`${col} = ?`);
      vals.push(val);
    };

    if ('name' in patch) set('name', String(patch.name).trim() || existing.name);
    if ('group_name' in patch) set('group_name', String(patch.group_name || '默认分组').trim());
    if ('tags' in patch) set('tags_json', JSON.stringify(Array.isArray(patch.tags) ? patch.tags : []));
    if ('notes' in patch) set('notes', String(patch.notes ?? ''));
    if ('pool_role' in patch) {
      const role = patch.pool_role === 'reserve' ? 'reserve' : 'active';
      set('pool_role', role);
      if (!('enabled' in patch)) {
        set('enabled', role === 'reserve' ? 0 : 1);
      }
    }
    if ('enabled' in patch) set('enabled', patch.enabled ? 1 : 0);
    if ('active_session_id' in patch) set('active_session_id', patch.active_session_id || null);

    if ('cookieHeader' in patch) {
      set('cookie_enc', patch.cookieHeader ? this.vault.encrypt(patch.cookieHeader) : null);
      set('cookie_hash', patch.cookieHash ?? null);
      set('cookie_expires_at', patch.cookieExpiresAt ?? null);
      if (patch.cookieHeader && existing.status === 'needs_login') {
        set('status', 'idle');
        set('status_detail', '已更新登录态');
      }
    }

    if ('proxyMode' in patch) {
      set('proxy_mode', patch.proxyMode);
      if (patch.proxyMode === 'direct') {
        set('proxy_id', null);
        set('proxy_enc', null);
        set('proxy_masked', null);
      } else if (patch.proxyMode === 'pool') {
        set('proxy_id', patch.proxyId || null);
        set('proxy_enc', null);
        set('proxy_masked', null);
      } else if (patch.proxyMode === 'custom') {
        set('proxy_id', null);
        if (patch.proxyUrl) {
          set('proxy_enc', this.vault.encrypt(patch.proxyUrl));
          set('proxy_masked', patch.proxyMasked || null);
        }
      }
      // Reset stale exit IP whenever proxy routing changes
      set('exit_ip', null);
      set('exit_region', null);
      set('exit_timezone', null);
      set('ip_type', null);
      set('isp_org', null);
      set('proxy_latency_ms', null);
      set('proxy_checked_at', null);
    }

    if ('status' in patch) set('status', patch.status);
    if ('status_detail' in patch) set('status_detail', String(patch.status_detail ?? ''));
    if ('vm_id' in patch) set('vm_id', patch.vm_id || null);
    if ('muse_email' in patch) set('muse_email', patch.muse_email || null);
    if ('muse_name' in patch) set('muse_name', patch.muse_name || null);
    if ('pickupUrl' in patch) set('pickup_url_enc', patch.pickupUrl ? this.vault.encrypt(patch.pickupUrl) : null);
    if ('quota' in patch) set('quota_json', patch.quota ? JSON.stringify(patch.quota) : null);
    if ('exit_ip' in patch) set('exit_ip', patch.exit_ip || null);
    if ('exit_region' in patch) set('exit_region', patch.exit_region || null);
    if ('exit_timezone' in patch) set('exit_timezone', patch.exit_timezone || null);
    if ('ip_type' in patch) set('ip_type', patch.ip_type || null);
    if ('isp_org' in patch) set('isp_org', patch.isp_org || null);
    if ('proxy_latency_ms' in patch) set('proxy_latency_ms', patch.proxy_latency_ms ?? null);
    if ('proxy_checked_at' in patch) set('proxy_checked_at', patch.proxy_checked_at || null);
    if ('last_used_at' in patch) set('last_used_at', patch.last_used_at || null);
    if ('last_checked_at' in patch) set('last_checked_at', patch.last_checked_at || null);

    set('updated_at', nowIso());
    vals.push(id);
    this.db.prepare(`UPDATE accounts SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    return this.getAccountPublic(id);
  }

  deleteAccount(id) {
    return this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0;
  }

  // ---- Batches & Tasks ----

  createBatch({
    title,
    mode,
    promptTemplate,
    items,
    targetAccountIds,
    useIsolatedThread = true,
    downloadMedia = true,
    waitSeconds = 240,
    captainAccountId = null,
    captainState = null,
  }) {
    const id = newId('bat_');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO batches(
          id, title, mode, prompt_template, items_json, target_account_ids_json,
          use_isolated_thread, download_media, wait_seconds,
          captain_account_id, captain_state_json,
          status, total_tasks, created_at
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)`
      )
      .run(
        id,
        title,
        mode,
        promptTemplate,
        JSON.stringify(items),
        JSON.stringify(targetAccountIds),
        useIsolatedThread ? 1 : 0,
        downloadMedia ? 1 : 0,
        waitSeconds,
        captainAccountId || null,
        captainState ? JSON.stringify(captainState) : null,
        ts
      );
    return this.getBatch(id);
  }

  updateBatch(id, patch) {
    const fields = [];
    const vals = [];
    const set = (c, v) => {
      fields.push(`${c} = ?`);
      vals.push(v);
    };
    if ('title' in patch) set('title', patch.title);
    if ('status' in patch) set('status', patch.status);
    if ('finished_at' in patch) set('finished_at', patch.finished_at ?? null);
    if ('captain_account_id' in patch) set('captain_account_id', patch.captain_account_id ?? null);
    if ('captain_state' in patch) set('captain_state_json', patch.captain_state ? JSON.stringify(patch.captain_state) : null);
    if (!fields.length) return this.getBatch(id);
    vals.push(id);
    this.db.prepare(`UPDATE batches SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    return this.getBatch(id);
  }

  createTask({ batchId, accountId, accountName, itemIndex, itemText, prompt }) {
    const id = newId('tsk_');
    this.db
      .prepare(
        `INSERT INTO tasks(id, batch_id, account_id, account_name, item_index, item_text, prompt, status, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, 'queued', ?)`
      )
      .run(id, batchId, accountId, accountName, itemIndex, itemText, prompt, nowIso());
    return this.getTask(id);
  }

  updateTask(id, patch) {
    const fields = [];
    const vals = [];
    const set = (c, v) => {
      fields.push(`${c} = ?`);
      vals.push(v);
    };
    if ('account_id' in patch) set('account_id', patch.account_id);
    if ('account_name' in patch) set('account_name', patch.account_name);
    if ('session_id' in patch) set('session_id', patch.session_id);
    if ('status' in patch) set('status', patch.status);
    if ('reply_text' in patch) set('reply_text', patch.reply_text ?? '');
    if ('commentary' in patch) set('commentary_json', JSON.stringify(patch.commentary || []));
    if ('media' in patch) set('media_json', JSON.stringify(patch.media || []));
    if ('choices' in patch) set('choices_json', JSON.stringify(patch.choices || []));
    if ('turns' in patch) set('turns_json', JSON.stringify(patch.turns || []));
    if ('pending_inputs' in patch) set('pending_inputs_json', JSON.stringify(patch.pending_inputs || []));
    if ('resolved_input_ids' in patch) set('resolved_input_ids_json', JSON.stringify(patch.resolved_input_ids || []));
    if ('browser_state' in patch) set('browser_state_json', patch.browser_state ? JSON.stringify(patch.browser_state) : null);
    if ('last_seq' in patch) set('last_seq', patch.last_seq ?? null);
    if ('has_secure_input' in patch) set('has_secure_input', patch.has_secure_input ? 1 : 0);
    if ('starred' in patch) set('starred', patch.starred ? 1 : 0);
    if ('error_code' in patch) set('error_code', patch.error_code ?? null);
    if ('error_message' in patch) set('error_message', patch.error_message ?? null);
    if ('started_at' in patch) set('started_at', patch.started_at);
    if ('finished_at' in patch) set('finished_at', patch.finished_at);
    if ('duration_ms' in patch) set('duration_ms', patch.duration_ms);
    if (!fields.length) return this.getTask(id);
    vals.push(id);
    this.db.prepare(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`).run(...vals);
    return this.getTask(id);
  }

  /**
   * Atomically claim a queued task for execution so concurrent runners or retries
   * can never execute the same task twice.
   */
  claimQueuedTask(id) {
    const res = this.db
      .prepare(`UPDATE tasks SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'`)
      .run(nowIso(), id);
    return res.changes > 0;
  }

  syncBatchCounters(batchId) {
    const meta = this.db.prepare('SELECT mode, captain_state_json FROM batches WHERE id = ?').get(batchId);
    const counts = this.db
      .prepare(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN status IN ('failed', 'cancelled') THEN 1 ELSE 0 END) as failed,
          SUM(CASE WHEN status IN ('queued', 'running') THEN 1 ELSE 0 END) as pending
         FROM tasks WHERE batch_id = ?`
      )
      .get(batchId);
    const total = counts.total || 0;
    const completed = counts.completed || 0;
    const failed = counts.failed || 0;
    const pending = counts.pending || 0;

    let status = 'running';
    let finishedAt = null;
    const captainState = meta?.captain_state_json ? JSON.parse(meta.captain_state_json) : null;
    const captainBusy =
      captainState &&
      ['planning', 'awaiting_confirm', 'executing', 'reviewing', 'synthesizing'].includes(captainState.phase);

    if (captainBusy) {
      status = captainState.phase === 'awaiting_confirm' ? 'queued' : 'running';
      finishedAt = null;
    } else if (meta?.mode === 'captain' && captainState?.phase === 'failed') {
      status = 'failed';
      finishedAt = nowIso();
    } else if (total === 0) {
      status = 'completed';
      finishedAt = nowIso();
    } else if (pending === 0) {
      finishedAt = nowIso();
      if (failed === 0) status = 'completed';
      else if (completed === 0) status = 'failed';
      else status = 'partial';
    }

    this.db
      .prepare(
        `UPDATE batches SET total_tasks = ?, completed_tasks = ?, failed_tasks = ?, status = ?, finished_at = CASE WHEN ? IS NULL AND ? = 'running' THEN NULL ELSE COALESCE(?, finished_at) END
         WHERE id = ?`
      )
      .run(total, completed, failed, status, finishedAt, status, finishedAt, batchId);
    return this.getBatch(batchId);
  }

  _formatTask(r) {
    if (!r) return null;
    return {
      ...r,
      commentary: JSON.parse(r.commentary_json || '[]'),
      media: JSON.parse(r.media_json || '[]'),
      choices: JSON.parse(r.choices_json || '[]'),
      turns: JSON.parse(r.turns_json || '[]'),
      pending_inputs: JSON.parse(r.pending_inputs_json || '[]'),
      resolved_input_ids: JSON.parse(r.resolved_input_ids_json || '[]'),
      browser_state: r.browser_state_json ? JSON.parse(r.browser_state_json) : null,
      has_secure_input: Boolean(r.has_secure_input),
      starred: Boolean(r.starred),
    };
  }

  _formatBatch(r) {
    if (!r) return null;
    return {
      ...r,
      items: JSON.parse(r.items_json || '[]'),
      target_account_ids: JSON.parse(r.target_account_ids_json || '[]'),
      use_isolated_thread: Boolean(r.use_isolated_thread),
      download_media: Boolean(r.download_media),
      captain_account_id: r.captain_account_id || null,
      captain_state: r.captain_state_json ? JSON.parse(r.captain_state_json) : null,
    };
  }

  getTask(id) {
    return this._formatTask(this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
  }

  getBatch(id) {
    const b = this._formatBatch(this.db.prepare('SELECT * FROM batches WHERE id = ?').get(id));
    if (!b) return null;
    b.tasks = this.db
      .prepare('SELECT * FROM tasks WHERE batch_id = ? ORDER BY item_index ASC, created_at ASC')
      .all(id)
      .map((r) => this._formatTask(r));
    return b;
  }

  listBatches(limit = 50) {
    return this.db
      .prepare('SELECT * FROM batches ORDER BY created_at DESC LIMIT ?')
      .all(limit)
      .map((r) => this._formatBatch(r));
  }

  deleteBatch(id) {
    return this.db.prepare('DELETE FROM batches WHERE id = ?').run(id).changes > 0;
  }

  // ---- Messages (Direct Chat) ----

  addMessage({ accountId, accountName = '', sessionId = '', role, seq = null, text = '', media = [] }) {
    const id = newId('msg_');
    const ts = nowIso();
    const resolvedName = accountName || this.getAccountPublic(accountId)?.name || '';
    this.db
      .prepare(
        `INSERT INTO messages(id, account_id, account_name, session_id, role, seq, text, media_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, accountId, resolvedName, sessionId || '', role, seq, text, JSON.stringify(media || []), ts);
    return {
      id,
      account_id: accountId,
      account_name: resolvedName,
      session_id: sessionId || '',
      role,
      seq,
      text,
      media: media || [],
      created_at: ts,
    };
  }

  listMessages(accountId, sessionId = '', limit = 100) {
    return this.db
      .prepare(
        `SELECT * FROM messages WHERE account_id = ? AND session_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?`
      )
      .all(accountId, sessionId || '', limit)
      .reverse()
      .map((r) => ({ ...r, media: JSON.parse(r.media_json || '[]') }));
  }

  // ---- Encrypted Local Prefill Profiles (Secure Store helper) ----

  _maskUserPreview(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (s.includes('@')) {
      const [local, dom] = s.split('@');
      const head = local.length <= 2 ? local[0] + '*' : local.slice(0, 2) + '***';
      return `${head}@${dom}`;
    }
    return s.length <= 3 ? s[0] + '**' : s.slice(0, 2) + '***' + s.slice(-1);
  }

  _publicPrefill(row) {
    if (!row) return null;
    return {
      id: row.id,
      label: row.label,
      domain_pattern: row.domain_pattern,
      username_preview: row.username_preview,
      has_password: Boolean(row.password_enc),
      notes: row.notes || '',
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  listPrefills() {
    return this.db
      .prepare('SELECT * FROM prefill_profiles ORDER BY updated_at DESC')
      .all()
      .map((r) => this._publicPrefill(r));
  }

  savePrefill({ id = null, label = '', domain_pattern = '', username = '', password = '', notes = '' }) {
    const cleanDomain = String(domain_pattern || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    const cleanLabel = String(label || cleanDomain || '常用登录档案').trim();
    const cleanUser = String(username || '').trim();
    const ts = nowIso();

    // Upsert by id, or by exact (domain_pattern + username_preview) if saving from Secure Input modal
    let existing = id ? this.db.prepare('SELECT * FROM prefill_profiles WHERE id = ?').get(id) : null;
    if (!existing && cleanDomain && cleanUser) {
      const rows = this.db.prepare('SELECT * FROM prefill_profiles WHERE domain_pattern = ?').all(cleanDomain);
      existing = rows.find((r) => {
        try {
          return r.username_enc && this.vault.decrypt(r.username_enc) === cleanUser;
        } catch {
          return false;
        }
      });
    }

    if (existing) {
      this.db
        .prepare(
          `UPDATE prefill_profiles
           SET label = ?, domain_pattern = ?, username_enc = ?, username_preview = ?, password_enc = ?, notes = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          cleanLabel,
          cleanDomain,
          cleanUser ? this.vault.encrypt(cleanUser) : existing.username_enc,
          cleanUser ? this._maskUserPreview(cleanUser) : existing.username_preview,
          password ? this.vault.encrypt(password) : existing.password_enc,
          String(notes ?? existing.notes ?? ''),
          ts,
          existing.id
        );
      return this._publicPrefill(this.db.prepare('SELECT * FROM prefill_profiles WHERE id = ?').get(existing.id));
    }

    const newPid = newId('pf_');
    this.db
      .prepare(
        `INSERT INTO prefill_profiles(id, label, domain_pattern, username_enc, username_preview, password_enc, notes, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        newPid,
        cleanLabel,
        cleanDomain,
        cleanUser ? this.vault.encrypt(cleanUser) : '',
        this._maskUserPreview(cleanUser),
        password ? this.vault.encrypt(password) : '',
        String(notes || ''),
        ts,
        ts
      );
    return this._publicPrefill(this.db.prepare('SELECT * FROM prefill_profiles WHERE id = ?').get(newPid));
  }

  revealPrefill(id) {
    const row = this.db.prepare('SELECT * FROM prefill_profiles WHERE id = ?').get(id);
    if (!row) return null;
    return {
      ...this._publicPrefill(row),
      username: row.username_enc ? this.vault.decrypt(row.username_enc) : '',
      password: row.password_enc ? this.vault.decrypt(row.password_enc) : '',
    };
  }

  deletePrefill(id) {
    return this.db.prepare('DELETE FROM prefill_profiles WHERE id = ?').run(id).changes > 0;
  }

  // ---- Prompt & Quick-Reply Presets ----

  listPromptPresets(kind = null) {
    const rows = kind
      ? this.db.prepare('SELECT * FROM prompt_presets WHERE kind = ? ORDER BY created_at ASC').all(kind)
      : this.db.prepare('SELECT * FROM prompt_presets ORDER BY created_at ASC').all();
    return rows.map((r) => ({
      ...r,
      expect_media: Boolean(r.expect_media),
      anti_question: Boolean(r.anti_question),
    }));
  }

  createPromptPreset({ kind = 'dispatch', title, body, expect_media = false, anti_question = true }) {
    const id = newId('pre_');
    const cleanKind = kind === 'followup' ? 'followup' : 'dispatch';
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').trim();
    if (!cleanTitle || !cleanBody) throw new Error('模板标题与内容不能为空');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO prompt_presets(id, kind, title, body, expect_media, anti_question, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, cleanKind, cleanTitle, cleanBody, expect_media ? 1 : 0, anti_question ? 1 : 0, ts);
    return this.listPromptPresets().find((x) => x.id === id);
  }

  deletePromptPreset(id) {
    return this.db.prepare('DELETE FROM prompt_presets WHERE id = ?').run(id).changes > 0;
  }

  close() {
    this.db.close();
  }
}
