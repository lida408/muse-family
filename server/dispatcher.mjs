/**
 * Multi-Account Task Dispatcher & Unified Result Collector.
 *
 * Modes:
 *   - broadcast  : send the same prompt concurrently to every selected account
 *   - shard      : fan out N items (`{{item}}`) dynamically across selected healthy accounts
 *   - least_busy : automatically pick the healthiest, least-recently-used account
 *   - captain    : one Captain account autonomously plans/names/delegates to a squad,
 *                  auto-reviews & issues targeted follow-ups (capped 0-2 rounds), then ranks & synthesizes
 *
 * Per-account concurrency is strictly 1 task at a time so each account's Noise stream
 * and chat history never collide, while 10-50 accounts run concurrently in parallel.
 */
import path from 'node:path';
import fs from 'node:fs';
import { nowIso } from './db.mjs';

export const SINGLE_ACCOUNT_CAPTAIN_ROLES = [
  {
    key: 'Architect',
    tag: '[Architect]',
    roleLabel: '[Architect] System Architecture & Blueprint',
    focus:
      'You are acting strictly as the Principal System Architect ([Architect]). Deliver a rigorous architecture blueprint, clear module/interface contracts, trade-offs, and risk boundaries. Do NOT ask clarifying questions—execute directly.',
  },
  {
    key: 'Builder',
    tag: '[Builder]',
    roleLabel: '[Builder] Core Implementation & Deliverables',
    focus:
      'You are acting strictly as the Lead Builder ([Builder]). Deliver concrete, production-ready implementation code / actionable execution artifacts with clean error handling. Do NOT ask clarifying questions—execute directly.',
  },
  {
    key: 'Reviewer',
    tag: '[Reviewer]',
    roleLabel: '[Reviewer] Adversarial Audit, Security & QA',
    focus:
      'You are acting strictly as the Staff Critical Reviewer ([Reviewer]). Stress-test assumptions, audit security and failure modes, verify edge cases, and provide an actionable QA verification checklist. Do NOT ask clarifying questions—execute directly.',
  },
];

export function renderPrompt(template, item, index) {
  const tpl = String(template || '').trim();
  const val = String(item ?? '').trim();
  if (!tpl) return val;
  if (tpl.includes('{{item}}') || tpl.includes('{{index}}')) {
    return tpl.replaceAll('{{item}}', val).replaceAll('{{index}}', String(index + 1));
  }
  return val ? `${tpl}\n\n${val}` : tpl;
}

/**
 * Robustly extract a JSON object from an LLM reply (supports raw JSON, ```json fences,
 * or prose wrapping a balanced `{ ... }` object).
 */
export function extractJsonObject(raw, preferredKeys = []) {
  const text = String(raw || '').trim();
  if (!text) return null;

  const candidates = [];
  const tryParse = (s) => {
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) candidates.push(obj);
    } catch {
      // ignore invalid JSON candidate
    }
  };

  tryParse(text);

  // Check markdown fenced code blocks first
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    tryParse(m[1].trim());
  }

  // Balanced top-level `{ ... }` scanner respecting quoted strings
  let depth = 0;
  let inStr = false;
  let escape = false;
  let start = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          tryParse(text.slice(start, i + 1));
          start = -1;
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  if (preferredKeys.length > 0) {
    const scored = candidates
      .map((obj) => ({
        obj,
        score: preferredKeys.reduce((s, k) => s + (k in obj ? 1 : 0), 0),
      }))
      .sort((a, b) => b.score - a.score);
    if (scored[0].score > 0) return scored[0].obj;
  }
  return candidates[0];
}

export class Dispatcher {
  constructor({ store, pool, events, dataDir }) {
    this.store = store;
    this.pool = pool;
    this.events = events;
    this.mediaRoot = path.join(dataDir, 'media');
    fs.mkdirSync(this.mediaRoot, { recursive: true, mode: 0o700 });

    this.runningAccountIds = new Set();
    this.cancelledBatches = new Set();
    this.cancelledTasks = new Set();
    this.activeBatchPromises = new Map();
    this.batchExtras = new Map();
  }

  _saveAttachments(batchId, attachments) {
    const saved = [];
    if (!Array.isArray(attachments) || attachments.length === 0) return saved;
    const upDir = path.join(this.mediaRoot, batchId, '_inputs');
    fs.mkdirSync(upDir, { recursive: true, mode: 0o700 });
    for (const att of attachments.slice(0, 8)) {
      if (!att?.data_base64 || !att?.filename) continue;
      const ext = path.extname(String(att.filename)).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
      const safeStem =
        path
          .basename(String(att.filename), path.extname(String(att.filename)))
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 40) || 'file';
      const safeName = `${Date.now()}_${saved.length}_${safeStem}${ext}`;
      const dest = path.join(upDir, safeName);
      fs.writeFileSync(dest, Buffer.from(att.data_base64, 'base64'));
      saved.push({ local_path: dest, filename: att.filename, mime: att.mime || '' });
    }
    return saved;
  }

  _ensureTurns(task) {
    if (Array.isArray(task.turns) && task.turns.length > 0) return [...task.turns];
    const turns = [];
    if (task.prompt) {
      turns.push({ role: 'user', text: task.prompt, at: task.created_at || nowIso() });
    }
    if (task.reply_text || (task.choices && task.choices.length) || (task.media && task.media.length)) {
      turns.push({
        role: 'assistant',
        text: task.reply_text || '',
        choices: task.choices || [],
        media: task.media || [],
        commentary: task.commentary || [],
        seq: task.last_seq || null,
        at: task.finished_at || nowIso(),
      });
    }
    return turns;
  }

  _eligibleAccounts(requestedIds = null) {
    const all = this.store.listAccounts().filter((a) => a.enabled && a.has_cookie && !a.proxy_missing);
    const healthy = all.filter((a) => a.status !== 'auth_expired' && a.status !== 'checkpoint_required');
    if (Array.isArray(requestedIds)) {
      if (requestedIds.length === 0) return [];
      const set = new Set(requestedIds);
      return healthy.filter((a) => set.has(a.id));
    }
    return healthy;
  }

  /**
   * Anti-burst stagger delay with ±35% human-like jitter so N accounts never hit Meta's
   * gateway in the exact same millisecond. Cancels cleanly if batch/task is aborted.
   */
  async _staggerDelay(batchId, task, index, staggerSeconds) {
    const baseSec = Math.max(0, Math.min(20, Number(staggerSeconds) || 0));
    if (baseSec <= 0 || index <= 0) return;
    const jitter = 0.65 + Math.random() * 0.7;
    const delayMs = Math.round(index * baseSec * 1000 * jitter);
    if (delayMs <= 150) return;
    this.events?.emit('task.progress', {
      batch_id: batchId,
      task_id: task.id,
      account_id: task.account_id,
      stage: 'stagger',
      message: `防风控错峰等待 ${(delayMs / 1000).toFixed(1)}s 后启动…`,
    });
    const deadline = Date.now() + delayMs;
    while (Date.now() < deadline) {
      if (this.cancelledBatches.has(batchId) || this.cancelledTasks.has(task.id)) return;
      await new Promise((r) => setTimeout(r, Math.min(350, deadline - Date.now())));
    }
  }

  /**
   * Run `workerFn(item, idx)` with a strict concurrency cap (`maxConcurrency === 0` means unlimited).
   */
  async _runWithConcurrency(items, maxConcurrency, workerFn) {
    const cap = Math.max(0, Math.min(50, Number(maxConcurrency) || 0));
    if (cap <= 0 || cap >= items.length) {
      return Promise.allSettled(items.map((item, idx) => workerFn(item, idx)));
    }
    let cursor = 0;
    const runners = Array.from({ length: cap }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        try {
          await workerFn(items[idx], idx);
        } catch {
          // individual task errors are captured inside _executeTask
        }
      }
    });
    await Promise.all(runners);
  }

  _enforceDirectBatchSafety(targetAccounts, { allowDirectBatch = false, dryRun = false } = {}) {
    if (dryRun || allowDirectBatch) return;
    const uniqueReal = new Map();
    for (const acc of targetAccounts || []) {
      const realId = acc?.account_id || acc?.id;
      if (!realId) continue;
      const realAcc = this.store.getAccountPublic(realId) || acc;
      uniqueReal.set(realId, realAcc);
    }
    const distinct = [...uniqueReal.values()];
    if (distinct.length >= 3 && distinct.every((a) => (a.proxy_mode || 'direct') === 'direct')) {
      const n = distinct.length;
      const err = new Error(
        `[Safety Guard / 安全护栏] Blocked concurrent dispatch to ${n} accounts sharing a single direct IP (proxy_mode="direct") to prevent automated multi-account session checkpoints. Bind isolated per-account proxies first, or pass allowDirectBatch: true to override. / 已拦截 ${n} 个直连 (direct) 账号同出口批量并发，防止同 IP 批量触发平台安全复核；请先配置独立网络会话隔离，或显式传入 allowDirectBatch: true 确认放行。`
      );
      err.code = 'DIRECT_BATCH_SAFETY_GUARD';
      err.status = 400;
      throw err;
    }
  }

  /**
   * Plan & submit a batch (or dry-run preview without executing).
   */
  submit({
    title = '',
    mode = 'broadcast',
    promptTemplate = '',
    items = [],
    accountIds = null,
    captainAccountId = null,
    captainMaxRounds = 1,
    captainConfirmPlan = false,
    staggerSeconds = 0,
    maxConcurrency = 0,
    useIsolatedThread = true,
    downloadMedia = true,
    expectMedia = false,
    attachments = [],
    waitSeconds = 240,
    allowDirectBatch = false,
    dryRun = false,
  }) {
    if (mode === 'captain') {
      return this.submitCaptainBatch({
        title,
        goal: promptTemplate,
        captainAccountId,
        squadAccountIds: accountIds,
        reviewRoundsMax: captainMaxRounds,
        confirmPlan: captainConfirmPlan,
        staggerSeconds,
        maxConcurrency,
        useIsolatedThread,
        downloadMedia,
        expectMedia,
        attachments,
        waitSeconds,
        allowDirectBatch,
        dryRun,
      });
    }
    if (!['broadcast', 'shard', 'least_busy'].includes(mode)) {
      throw new Error(`不支持的派发模式: ${mode}`);
    }
    if (Array.isArray(accountIds) && accountIds.length === 0) {
      throw new Error('请至少选择 1 名执行成员（成员列表为空，已阻止自动扩大到全员）');
    }
    const eligible = this._eligibleAccounts(accountIds);
    if (eligible.length === 0) {
      throw new Error('没有可用的已登录 Muse 账号（请先导入或登录至少 1 个启用中且代理正常的账号）');
    }

    const cleanItems = (Array.isArray(items) ? items : [])
      .map((s) => String(s ?? '').trim())
      .filter(Boolean);

    const plannedTasks = [];
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if (mode === 'broadcast') {
      const prompt = renderPrompt(promptTemplate, cleanItems[0] || '', 0) || (hasAttachments ? '请阅读并分析我上传的附件内容。' : '');
      if (!prompt) throw new Error('提示词和附件不能同时为空');
      eligible.forEach((acc, idx) => {
        plannedTasks.push({
          accountId: acc.id,
          accountName: acc.name,
          itemIndex: idx,
          itemText: acc.name,
          prompt,
        });
      });
    } else if (mode === 'shard') {
      if (cleanItems.length === 0) {
        throw new Error('分片并发模式需要至少 1 条子任务项（每行一条）');
      }
      cleanItems.forEach((item, idx) => {
        const prompt = renderPrompt(promptTemplate, item, idx);
        // Initial round-robin assignment; dynamically claimed at execution time by first free account
        const assigned = eligible[idx % eligible.length];
        plannedTasks.push({
          accountId: assigned.id,
          accountName: assigned.name,
          itemIndex: idx,
          itemText: item,
          prompt,
        });
      });
    } else {
      // least_busy: pick least-recently-used healthy account
      const prompt = renderPrompt(promptTemplate, cleanItems[0] || '', 0) || (hasAttachments ? '请阅读并分析我上传的附件内容。' : '');
      if (!prompt) throw new Error('提示词和附件不能同时为空');
      const sorted = [...eligible].sort((a, b) => {
        const busyA = this.runningAccountIds.has(a.id) ? 1 : 0;
        const busyB = this.runningAccountIds.has(b.id) ? 1 : 0;
        if (busyA !== busyB) return busyA - busyB;
        const score = (s) => (s === 'online' ? 0 : s === 'idle' ? 1 : 2);
        if (score(a.status) !== score(b.status)) return score(a.status) - score(b.status);
        // Prefer account with higher remaining quota %
        const remA = a.quota?.remaining_percent ?? 50;
        const remB = b.quota?.remaining_percent ?? 50;
        if (remA !== remB) return remB - remA;
        return String(a.last_used_at || '').localeCompare(String(b.last_used_at || ''));
      });
      const chosen = sorted[0];
      plannedTasks.push({
        accountId: chosen.id,
        accountName: chosen.name,
        itemIndex: 0,
        itemText: cleanItems[0] || '',
        prompt,
      });
    }

    const dispatchedAccountIds = [...new Set(plannedTasks.map((t) => t.accountId))];
    const dispatchedAccounts = dispatchedAccountIds
      .map((id) => eligible.find((a) => a.id === id))
      .filter(Boolean);
    this._enforceDirectBatchSafety(dispatchedAccounts, { allowDirectBatch, dryRun });

    if (dryRun) {
      return {
        dryRun: true,
        mode,
        targetAccounts: eligible.map((a) => ({ id: a.id, name: a.name, status: a.status })),
        plannedCount: plannedTasks.length,
        plannedTasks: plannedTasks.slice(0, 50),
      };
    }

    const batchTitle =
      title.trim() ||
      `${mode === 'broadcast' ? '广播派单' : mode === 'shard' ? '分片并发' : '智能挑单'} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;

    const batch = this.store.createBatch({
      title: batchTitle,
      mode,
      promptTemplate,
      items: cleanItems,
      targetAccountIds: eligible.map((a) => a.id),
      useIsolatedThread,
      downloadMedia,
      waitSeconds: Math.max(20, Math.min(900, Number(waitSeconds) || (expectMedia ? 480 : 240))),
    });

    // Save batch file/document/image attachments once on disk so every task worker can upload them
    const savedAttachments = this._saveAttachments(batch.id, attachments);
    this.batchExtras.set(batch.id, {
      expectMedia: Boolean(expectMedia),
      attachments: savedAttachments,
      staggerSeconds: Math.max(0, Math.min(20, Number(staggerSeconds) || 0)),
      maxConcurrency: Math.max(0, Math.min(50, Number(maxConcurrency) || 0)),
    });

    for (const pt of plannedTasks) {
      this.store.createTask({
        batchId: batch.id,
        accountId: pt.accountId,
        accountName: pt.accountName,
        itemIndex: pt.itemIndex,
        itemText: pt.itemText,
        prompt: pt.prompt,
      });
    }

    const fullBatch = this.store.syncBatchCounters(batch.id);
    this.events?.emit('batch.created', { batch: fullBatch });

    const promise = this._runBatch(fullBatch.id, eligible.map((a) => a.id));
    this.activeBatchPromises.set(fullBatch.id, promise);
    promise.finally(() => {
      this.activeBatchPromises.delete(fullBatch.id);
      this.cancelledBatches.delete(fullBatch.id);
    });

    return fullBatch;
  }

  // ---- Captain Orchestration Mode (🎖 队长带队模式) ----

  _buildSingleAccountRoleSquad(captain) {
    return SINGLE_ACCOUNT_CAPTAIN_ROLES.map((spec) => ({
      ...captain,
      id: captain.id,
      account_id: captain.id,
      slot_key: `${captain.id}#${spec.key}`,
      name: spec.tag,
      role_key: spec.key,
      role_tag: spec.tag,
      role_label: spec.roleLabel,
      role_focus: spec.focus,
      single_account_role: true,
    }));
  }

  _resolveCaptainAndSquad({ captainAccountId = null, squadAccountIds = null } = {}) {
    const allEligible = this._eligibleAccounts(null);
    if (allEligible.length === 0) {
      throw new Error('没有可用的已登录 Muse 账号（请先导入或登录至少 1 个启用中的账号）');
    }

    let captain = captainAccountId
      ? allEligible.find((a) => a.id === captainAccountId)
      : allEligible.find((a) => a.group_name === '我的主力' || a.group_name === 'Main') ||
        allEligible[0];
    if (!captain) {
      throw new Error('所选队长账号不可用或未登录，请在成员中选择已登录的队长');
    }

    // Single-Account Multi-Role Squad: when only 1 eligible account exists (or caller explicitly targets just captain),
    // run 3 distinct specialist role tasks ([Architect], [Builder], [Reviewer]) sequentially on that 1 account!
    if (allEligible.length === 1) {
      if (Array.isArray(squadAccountIds) && squadAccountIds.some((id) => id && id !== captain.id)) {
        throw new Error('所选队员均不可用（请检查登录态、熔断或代理绑定状态）');
      }
      return {
        captain,
        squad: this._buildSingleAccountRoleSquad(captain),
        singleAccountMultiRole: true,
      };
    }

    if (Array.isArray(squadAccountIds)) {
      if (squadAccountIds.length === 1 && squadAccountIds[0] === captain.id) {
        return {
          captain,
          squad: this._buildSingleAccountRoleSquad(captain),
          singleAccountMultiRole: true,
        };
      }
      const reqSet = new Set(squadAccountIds.filter((id) => id && id !== captain.id));
      if (reqSet.size === 0) {
        throw new Error(`队长「${captain.name}」至少需要 1 名明确勾选的执行队员（已阻止自动扩大到全员）`);
      }
      const squad = allEligible.filter((a) => a.id !== captain.id && reqSet.has(a.id));
      if (squad.length === 0) {
        throw new Error(`所选队员均不可用（请检查登录态、熔断或代理绑定状态）`);
      }
      return { captain, squad, singleAccountMultiRole: false };
    }

    const squad = allEligible.filter((a) => a.id !== captain.id);
    if (squad.length === 0) {
      return {
        captain,
        squad: this._buildSingleAccountRoleSquad(captain),
        singleAccountMultiRole: true,
      };
    }
    return { captain, squad, singleAccountMultiRole: false };
  }

  _matchSquadMember(rawName, squad) {
    const needle = String(rawName || '').trim();
    if (!needle) return null;
    const exact = squad.find((a) => a.name === needle || a.slot_key === needle || (!a.single_account_role && a.id === needle));
    if (exact) return exact;
    const lower = needle.toLowerCase();
    const stripped = lower.replace(/^\[|\]$/g, '').trim();
    const ci = squad.find((a) => {
      const aLower = String(a.name || '').toLowerCase();
      const aStripped = aLower.replace(/^\[|\]$/g, '').trim();
      return aLower === lower || (stripped && aStripped === stripped) || (a.role_key && a.role_key.toLowerCase() === stripped);
    });
    if (ci) return ci;
    // Match standalone numeric shorthand e.g. "1" / "01号" / "成员01" -> "01" without substring collision
    const numMatch = needle.match(/^\D*0*(\d+)\D*$/);
    if (numMatch) {
      const n = parseInt(numMatch[1], 10);
      const byNum = squad.find((a) => /^\d+$/.test(a.name) && parseInt(a.name, 10) === n);
      if (byNum) return byNum;
    }
    return null;
  }

  _matchTaskMember(item, tasks) {
    if (!item || !Array.isArray(tasks) || tasks.length === 0) return null;
    if (item.task_id) {
      const byTid = tasks.find((t) => t.id === item.task_id);
      if (byTid) return byTid;
    }
    const needle = String(item.member || item.account || item.name || item.role || '').trim();
    if (needle) {
      const exact = tasks.find((t) => t.account_name === needle || t.id === needle);
      if (exact) return exact;
      const lower = needle.toLowerCase();
      const stripped = lower.replace(/^\[|\]$/g, '').trim();
      const ci = tasks.find((t) => {
        const tLower = String(t.account_name || '').toLowerCase();
        const tStripped = tLower.replace(/^\[|\]$/g, '').trim();
        return tLower === lower || (stripped && tStripped === stripped);
      });
      if (ci) return ci;
      const numMatch = needle.match(/^\D*0*(\d+)\D*$/);
      if (numMatch) {
        const n = parseInt(numMatch[1], 10);
        const byNum = tasks.find((t) => /^\d+$/.test(String(t.account_name || '')) && parseInt(t.account_name, 10) === n);
        if (byNum) return byNum;
      }
      const byUniqueAidNeedle = tasks.filter((t) => t.account_id === needle);
      if (byUniqueAidNeedle.length === 1) return byUniqueAidNeedle[0];
    }
    if (item.account_id) {
      const byAid = tasks.filter((t) => t.account_id === item.account_id);
      if (byAid.length === 1) return byAid[0];
    }
    return null;
  }

  _patchCaptainState(batchId, patch) {
    const cur = this.store.getBatch(batchId);
    if (!cur) return null;
    const nextState = { ...(cur.captain_state || {}), ...patch, updated_at: nowIso() };
    this.store.updateBatch(batchId, { captain_state: nextState });
    const synced = this.store.syncBatchCounters(batchId);
    this.events?.emit('batch.updated', { batch: synced });
    return synced;
  }

  submitCaptainBatch({
    title = '',
    goal = '',
    captainAccountId = null,
    squadAccountIds = null,
    reviewRoundsMax = 1,
    confirmPlan = false,
    staggerSeconds = 0,
    maxConcurrency = 0,
    useIsolatedThread = true,
    downloadMedia = true,
    expectMedia = false,
    attachments = [],
    waitSeconds = 240,
    allowDirectBatch = false,
    dryRun = false,
  }) {
    const cleanGoal = String(goal || '').trim();
    const hasAtt = Array.isArray(attachments) && attachments.length > 0;
    if (!cleanGoal && !hasAtt) {
      throw new Error('请先输入交给队长的总目标（或附带参考文件）');
    }
    const { captain, squad, singleAccountMultiRole } = this._resolveCaptainAndSquad({ captainAccountId, squadAccountIds });
    this._enforceDirectBatchSafety(squad, { allowDirectBatch, dryRun });
    const roundsMax = Math.max(0, Math.min(2, Number.isFinite(Number(reviewRoundsMax)) ? Number(reviewRoundsMax) : 1));

    if (dryRun) {
      return {
        dryRun: true,
        mode: 'captain',
        singleAccountMultiRole: Boolean(singleAccountMultiRole),
        captain: { id: captain.id, name: captain.name, group_name: captain.group_name },
        squad: squad.map((a) => ({
          id: a.id,
          name: a.name,
          ...(a.role_label ? { role: a.role_label } : {}),
          group_name: a.group_name,
        })),
        reviewRoundsMax: roundsMax,
        confirmPlan: Boolean(confirmPlan),
        plannedCount: squad.length,
      };
    }

    const effectiveGoal = cleanGoal || '请结合附带文件为队员分配任务并汇总最终成果。';
    const batchTitle =
      title.trim() ||
      `${captain.name}${singleAccountMultiRole ? '多角色评审团' : '带队'} · ${effectiveGoal.replace(/\s+/g, ' ').slice(0, 22)}${effectiveGoal.length > 22 ? '…' : ''}`;

    const initialCaptainState = {
      phase: 'planning',
      single_account_multi_role: Boolean(singleAccountMultiRole),
      captain_id: captain.id,
      captain_name: captain.name,
      captain_session_id: null,
      goal: effectiveGoal,
      confirm_plan: Boolean(confirmPlan),
      review_rounds_max: roundsMax,
      review_round: 0,
      strategy: '',
      naming_rule: '',
      plan: [],
      review_log: [],
      report_markdown: '',
      verdict: '',
      rankings: [],
      status_message: singleAccountMultiRole
        ? `单号多角色评审团已启动：队长「${captain.name}」正在为 [Architect] · [Builder] · [Reviewer] 制定三线分工…`
        : `队长「${captain.name}」正在统筹拆解目标与命名分工（队员 ${squad.length} 位）…`,
      error: null,
      updated_at: nowIso(),
    };

    const batch = this.store.createBatch({
      title: batchTitle,
      mode: 'captain',
      promptTemplate: effectiveGoal,
      items: squad.map((a) => a.name),
      targetAccountIds: singleAccountMultiRole ? [captain.id] : squad.map((a) => a.id),
      useIsolatedThread,
      downloadMedia,
      waitSeconds: Math.max(30, Math.min(900, Number(waitSeconds) || (expectMedia ? 480 : 240))),
      captainAccountId: captain.id,
      captainState: initialCaptainState,
    });

    const savedAttachments = this._saveAttachments(batch.id, attachments);
    this.batchExtras.set(batch.id, {
      expectMedia: Boolean(expectMedia),
      attachments: savedAttachments,
      staggerSeconds: Math.max(0, Math.min(20, Number(staggerSeconds) || 0)),
      maxConcurrency: Math.max(0, Math.min(50, Number(maxConcurrency) || 0)),
    });

    const fullBatch = this.store.syncBatchCounters(batch.id);
    this.events?.emit('batch.created', { batch: fullBatch });

    const promise = this._runCaptainPlan(fullBatch.id);
    this.activeBatchPromises.set(fullBatch.id, promise);
    promise.finally(() => {
      this.activeBatchPromises.delete(fullBatch.id);
      this.cancelledBatches.delete(fullBatch.id);
    });

    return fullBatch;
  }

  async _callCaptain(batchId, captainId, prompt, { sessionId = null, stageLabel = '思考中', attachments = [] } = {}) {
    const runtime = this.store.getAccountRuntime(captainId);
    if (!runtime || !runtime.cookie) {
      throw new Error('队长账号缺少有效 Cookie，请重新登录');
    }
    this.runningAccountIds.add(runtime.id);
    this.store.updateAccount(runtime.id, { status: 'busy', status_detail: `队长带队 · ${stageLabel}` });
    this.events?.emit('account.updated', { account: this.store.getAccountPublic(runtime.id) });

    try {
      const b = this.store.getBatch(batchId);
      const res = await this.pool.callAccount(
        runtime,
        'chat.send',
        {
          cookies: runtime.cookie,
          vm_id: runtime.vm_id,
          node_id: runtime.node_id,
          prompt,
          session_id: sessionId || null,
          use_isolated_thread: !sessionId,
          thread_title: `[队长指挥] ${(b?.title || '带队任务').replace(/^🎖\s*/, '')}`.slice(0, 60),
          expect_media: false,
          attachments: Array.isArray(attachments) ? attachments : [],
          wait_seconds: 180,
          download_media: false,
          media_dir: path.join(this.mediaRoot, batchId, '_captain'),
        },
        {
          timeoutMs: 220_000,
          onProgress: (prog) => {
            if (prog.message) {
              this._patchCaptainState(batchId, {
                status_message: `队长「${runtime.name}」${stageLabel}：${prog.message}`,
              });
            }
          },
        }
      );
      this.store.updateAccount(runtime.id, {
        status: 'online',
        status_detail: '就绪（队长）',
        vm_id: res.vm_id || runtime.vm_id,
        last_used_at: nowIso(),
      });
      return {
        reply_text: res.reply_text || '',
        session_id: res.session_id || sessionId || null,
      };
    } catch (err) {
      this.store.updateAccount(runtime.id, {
        status: err.code === 'AUTH_EXPIRED' ? 'auth_expired' : 'error',
        status_detail: `队长调度失败: ${err.message.slice(0, 140)}`,
      });
      throw err;
    } finally {
      this.runningAccountIds.delete(runtime.id);
      this.events?.emit('account.updated', { account: this.store.getAccountPublic(runtime.id) });
    }
  }

  async _runCaptainPlan(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch || batch.mode !== 'captain') return;
    const cs = batch.captain_state || {};
    const isMultiRole = Boolean(cs.single_account_multi_role);
    let squad;
    if (isMultiRole) {
      const solo = this.store.getAccountPublic(batch.captain_account_id);
      squad = solo && solo.enabled && solo.has_cookie ? this._buildSingleAccountRoleSquad(solo) : [];
    } else {
      squad = (batch.target_account_ids || [])
        .map((id) => this.store.getAccountPublic(id))
        .filter((a) => a && a.enabled && a.has_cookie);
    }

    if (squad.length === 0) {
      this._patchCaptainState(batchId, { phase: 'failed', error: '执行队员列表为空', status_message: '带队失败：无可用队员' });
      return;
    }

    const rosterText = squad
      .map((a, idx) => {
        if (a.single_account_role) {
          return `${idx + 1}. 专职角色「${a.name}」（职责定位：${a.role_label}）`;
        }
        const rem = typeof a.quota?.remaining_percent === 'number' ? `周余量 ${a.quota.remaining_percent}%` : '额度未知';
        return `${idx + 1}. 队员编号「${a.name}」（分组：${a.group_name}，${rem}${a.exit_region ? `，地区：${a.exit_region}` : ''}）`;
      })
      .join('\n');

    const planningPrompt = [
      isMultiRole
        ? `你是「缪缪世家」的总指挥队长（${cs.captain_name || '队长'}）。当前处于【单号多角色专家评审团模式（Single-Account Multi-Role Squad）】，请将总目标拆解为 3 个严格正交的专职角色任务（[Architect] 架构蓝图、[Builder] 核心实现、[Reviewer] 审校压测），依次在独立隔离会话中执行。`
        : `你是「缪缪世家」的总指挥队长（${cs.captain_name || '队长'}）。老板交给你一项团队总目标，请由你全权统筹规划并拆解给下列 ${squad.length} 名独立队员并行执行。`,
      '',
      `【老板总目标】`,
      cs.goal || batch.prompt_template,
      '',
      `【本次可调度${isMultiRole ? '专职角色' : '队员'}（共 ${squad.length} 位）】`,
      rosterText,
      '',
      `【队长铁律】`,
      `1. 所有命名、编号、邮箱/账号 Handle、防撞车规范、角色分工、执行细节全部由你当场拍板决定，绝对不要反问老板，也不允许任何队员反问老板。`,
      `2. 每位${isMultiRole ? '专职角色' : '队员'}拿到的是完全独立的专属指令（prompt），指令里必须写明该角色的职责边界与具体交付格式，并明确要求「不要反问确认，直接执行并汇报结果」。`,
      `3. 必须覆盖上述全部 ${squad.length} 位，且每个人的 member 字段必须严格使用上述编号原文（如 "${squad[0].name}"）。`,
      `4. 请仅输出一个合法的 JSON 对象（不要加多余寒暄），格式严格如下：`,
      '```json',
      '{',
      '  "strategy": "一句话说明你的统筹策略与执行思路",',
      '  "naming_rule": "如涉及命名/编号/账号规范，写清你的防撞车规则（否则写无）",',
      '  "assignments": [',
      '    {',
      `      "member": "${squad[0].name}",`,
      '      "role": "简短标签（例如分配的唯一命名或细分方向，12字内）",',
      '      "prompt": "发给该成员的完整可执行指令（包含其专属分工、交付要求与禁止反问声明）"',
      '    }',
      '  ]',
      '}',
      '```',
    ].join('\n');

    try {
      const planAttachments = this.batchExtras?.get(batchId)?.attachments || [];
      const capRes = await this._callCaptain(batchId, batch.captain_account_id, planningPrompt, {
        stageLabel: isMultiRole ? '拆解多角色评审团分工' : '拆解任务与统筹命名',
        attachments: planAttachments,
      });
      if (this.cancelledBatches.has(batchId)) return;

      const parsed = extractJsonObject(capRes.reply_text, ['assignments', 'strategy']);
      const rawAssignments = Array.isArray(parsed?.assignments) ? parsed.assignments : [];

      const bySlotKey = new Map();
      for (const item of rawAssignments) {
        if (!item || typeof item !== 'object') continue;
        const matched = this._matchSquadMember(item.member || item.account || item.name || item.role, squad);
        const key = matched ? matched.slot_key || matched.id : null;
        if (!matched || !key || bySlotKey.has(key)) continue;
        const p = String(item.prompt || item.instruction || '').trim();
        if (!p) continue;
        bySlotKey.set(key, {
          account_id: matched.account_id || matched.id,
          member: matched.name,
          role: String(item.role || item.title || matched.role_label || `分工 #${bySlotKey.size + 1}`).trim().slice(0, 48),
          prompt: p,
        });
      }

      // Guarantee every selected squad member (or specialist role) gets a clean, distinct assignment even if Captain omitted any
      const plan = squad.map((acc, idx) => {
        const key = acc.slot_key || acc.id;
        const hit = bySlotKey.get(key);
        if (hit) return hit;
        if (acc.single_account_role) {
          return {
            account_id: acc.account_id || acc.id,
            member: acc.name,
            role: acc.role_label,
            prompt: `${acc.role_focus}\n\nObjective:\n${cs.goal || batch.prompt_template}`,
          };
        }
        return {
          account_id: acc.id,
          member: acc.name,
          role: `队员 ${acc.name}`,
          prompt: `你是「缪缪世家」第 ${acc.name} 号执行队员（总编号 #${idx + 1}）。请直接独立执行以下目标，所有细节自行采用合理默认值并确保标识带你的专属编号 ${acc.name} 不与他人冲突，不要反问确认，直接交付结果：\n\n${cs.goal || batch.prompt_template}`,
        };
      });

      const strategy = String(parsed?.strategy || '').trim() || capRes.reply_text.slice(0, 260);
      const namingRule = String(parsed?.naming_rule || '').trim();

      if (cs.confirm_plan) {
        this._patchCaptainState(batchId, {
          phase: 'awaiting_confirm',
          captain_session_id: capRes.session_id,
          strategy,
          naming_rule: namingRule,
          plan,
          status_message: `队长「${cs.captain_name}」已完成 ${plan.length} 位${isMultiRole ? '专职角色' : '队员'}的分工统筹，等待你批准发兵`,
        });
        return;
      }

      this._patchCaptainState(batchId, {
        phase: 'executing',
        captain_session_id: capRes.session_id,
        strategy,
        naming_rule: namingRule,
        plan,
        status_message: isMultiRole
          ? `队长已完成拆解，正在顺序执行 [Architect] · [Builder] · [Reviewer] 3 个专职角色…`
          : `队长已完成拆解，正在派发给 ${plan.length} 位队员并行执行…`,
      });

      await this._executeCaptainSquad(batchId);
    } catch (err) {
      this._patchCaptainState(batchId, {
        phase: 'failed',
        error: err.message,
        status_message: `队长拆解阶段失败：${err.message}`,
      });
    }
  }

  async approveCaptainPlan(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch || batch.mode !== 'captain') throw new Error('该批次不是队长带队模式');
    const cs = batch.captain_state || {};
    if (cs.phase !== 'awaiting_confirm') {
      throw new Error(`当前阶段（${cs.phase}）无需审批发兵`);
    }
    this._patchCaptainState(batchId, {
      phase: 'executing',
      status_message: `老板已批准，正在全军派发给 ${(cs.plan || []).length} 位队员并行执行…`,
    });
    const promise = this._executeCaptainSquad(batchId);
    this.activeBatchPromises.set(batchId, promise);
    promise.finally(() => this.activeBatchPromises.delete(batchId));
    return this.store.getBatch(batchId);
  }

  async _executeCaptainSquad(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch) return;
    const cs = batch.captain_state || {};
    const plan = Array.isArray(cs.plan) ? cs.plan : [];

    // 1. Create tasks if not yet materialized
    if ((batch.tasks || []).length === 0) {
      plan.forEach((p, idx) => {
        this.store.createTask({
          batchId,
          accountId: p.account_id,
          accountName: p.member,
          itemIndex: idx,
          itemText: p.role,
          prompt: p.prompt,
        });
      });
      this.store.syncBatchCounters(batchId);
    }

    const readyBatch = this.store.getBatch(batchId);
    this.events?.emit('batch.updated', { batch: readyBatch });

    // 2. Execute squad tasks (sequentially on 1 account in Single-Account Multi-Role mode; parallel fan-out across distinct accounts otherwise)
    const queued = (readyBatch.tasks || []).filter((t) => t.status === 'queued');
    if (cs.single_account_multi_role) {
      for (let idx = 0; idx < queued.length; idx += 1) {
        if (this.cancelledBatches.has(batchId)) break;
        const task = queued[idx];
        this._patchCaptainState(batchId, {
          status_message: `单号多角色顺序执行 (${idx + 1}/${queued.length})：${task.account_name} 正在产出专业交付…`,
        });
        await this._executeTask(readyBatch, task);
      }
    } else {
      const extras = this.batchExtras?.get(batchId) || {};
      const staggerSec = extras.staggerSeconds || 0;
      const maxConc = extras.maxConcurrency || 0;
      await this._runWithConcurrency(queued, maxConc, async (task, idx) => {
        if (staggerSec > 0 && idx > 0) await this._staggerDelay(batchId, task, maxConc > 0 ? idx % maxConc : idx, staggerSec);
        return this._executeTask(readyBatch, task);
      });
    }
    if (this.cancelledBatches.has(batchId)) return;

    // 3. Captain Auto-Review & Targeted Follow-Up Loop (capped 0..2 rounds)
    const maxRounds = Math.max(0, Math.min(2, Number(cs.review_rounds_max ?? 1)));
    await this._runCaptainReviewLoop(batchId, maxRounds);
    if (this.cancelledBatches.has(batchId)) return;

    // 4. Captain Final Synthesis, Ranking & Auto-Starring
    await this._runCaptainSynthesize(batchId);
  }

  /**
   * Allow Captain (default primary active account) to take over Round 2 of ANY existing batch (broadcast, shard, or captain):
   * reviews all current replies, automatically answers/corrects waiting/off-track members (skipping
   * human-only security/approval prompts), ranks deliverables, auto-stars Top 3, and writes a synthesis report!
   */
  async takeoverBatchWithCaptain(batchId, { captainAccountId = null, maxRounds = 1 } = {}) {
    const batch = this.store.getBatch(batchId);
    if (!batch) throw new Error('批次不存在');
    const tasks = batch.tasks || [];
    if (tasks.length === 0) throw new Error('该批次暂无可接管的成员任务');

    const allEligible = this._eligibleAccounts(null);
    const captain = captainAccountId
      ? allEligible.find((a) => a.id === captainAccountId)
      : allEligible.find((a) => a.group_name === '我的主力' || a.group_name === 'Main') ||
        allEligible[0];
    if (!captain) throw new Error('没有可用的队长账号（请先确保至少有一个正式编队账号在线）');

    const rounds = Math.max(0, Math.min(2, Number(maxRounds ?? 1)));
    const prevCs = batch.captain_state || {};
    this.store.updateBatch(batchId, {
      captain_account_id: captain.id,
      captain_state: {
        ...prevCs,
        phase: 'reviewing',
        captain_id: captain.id,
        captain_name: captain.name,
        goal: prevCs.goal || batch.prompt_template || batch.title,
        review_rounds_max: rounds,
        review_round: 1,
        review_log: Array.isArray(prevCs.review_log) ? prevCs.review_log : [],
        rankings: Array.isArray(prevCs.rankings) ? prevCs.rankings : [],
        takeover: true,
        status_message: `队长「${captain.name}」已中途接管本轮，正在通读全部 ${tasks.length} 位队员回执并自动拍板纠偏…`,
        error: null,
        updated_at: nowIso(),
      },
    });
    const synced = this.store.syncBatchCounters(batchId);
    this.events?.emit('batch.updated', { batch: synced });

    const promise = (async () => {
      try {
        await this._runCaptainReviewLoop(batchId, rounds);
        if (!this.cancelledBatches.has(batchId)) {
          await this._runCaptainSynthesize(batchId);
        }
      } catch (err) {
        this._patchCaptainState(batchId, {
          phase: 'completed',
          error: err.message,
          status_message: `队长接管遇到错误：${err.message}`,
        });
      }
    })();
    this.activeBatchPromises.set(batchId, promise);
    promise.finally(() => this.activeBatchPromises.delete(batchId));
    return synced;
  }

  async _runCaptainReviewLoop(batchId, maxRounds) {
    for (let round = 1; round <= maxRounds; round += 1) {
      if (this.cancelledBatches.has(batchId)) return;
      const curBatch = this.store.getBatch(batchId);
      const curCs = curBatch.captain_state || {};
      this._patchCaptainState(batchId, {
        phase: 'reviewing',
        review_round: round,
        status_message: `队长「${curCs.captain_name}」正在进行第 ${round}/${maxRounds} 轮自动巡检与质检…`,
      });

      const digest = (curBatch.tasks || []).map((t) => {
        const needsHuman =
          Boolean(t.has_secure_input) ||
          (t.pending_inputs || []).length > 0 ||
          ['AUTH_EXPIRED', 'CHECKPOINT_REQUIRED', 'PROXY_ERROR'].includes(t.error_code || '');
        return {
          task_id: t.id,
          account_id: t.account_id,
          member: t.account_name,
          role: t.item_text,
          status: t.status,
          needs_human: needsHuman,
          has_choices: (t.choices || []).length > 0,
          choices: (t.choices || []).flatMap((c) => c.options || []).slice(0, 6),
          reply_excerpt: String(t.reply_text || t.error_message || '').slice(0, 900),
          media_count: (t.media || []).length,
        };
      });

      const reviewPrompt = [
        `第 ${round} 轮全员回执已收齐，请队长进行巡检验收：`,
        '',
        '```json',
        JSON.stringify(digest, null, 2),
        '```',
        '',
        `【巡检规则】`,
        `1. 如果队员已完成任务、或清晰报告了客观限制（例如平台功能未开通、权限不足），请不要重复纠缠。`,
        `2. 如果队员出现 needs_human: true（需要人工登录/安全输入卡/代理异常），严禁自动追问，留给人工介入中心处理。`,
        `3. 仅对「给出了反问/选项等你拍板」「明显跑偏/撞名/敷衍未交付」的队员下发精准追问（prompt）。`,
        `4. 若全员无需追问，请直接返回空数组 "followups": []。`,
        `仅输出 JSON：`,
        '```json',
        '{',
        '  "review_note": "一句话巡检结论",',
        '  "followups": [',
        '    { "member": "02", "reason": "纠偏或代拍板原因", "prompt": "队长给 02 号的直接追问或拍板指令" }',
        '  ]',
        '}',
        '```',
      ].join('\n');

      try {
        const revRes = await this._callCaptain(batchId, curBatch.captain_account_id, reviewPrompt, {
          sessionId: curCs.captain_session_id,
          stageLabel: `第 ${round} 轮巡检质检`,
        });
        if (this.cancelledBatches.has(batchId)) return;

        const parsed = extractJsonObject(revRes.reply_text, ['followups', 'review_note']);
        const reviewNote = String(parsed?.review_note || '').trim() || '本轮巡检完成';
        const rawFollowups = Array.isArray(parsed?.followups) ? parsed.followups : [];

        const validFollowups = [];
        for (const f of rawFollowups) {
          if (!f || !f.prompt) continue;
          const task = this._matchTaskMember(f, curBatch.tasks || []);
          if (!task || !task.session_id) continue;
          // Never auto-followup tasks waiting on human security inputs, checkpoints, or broken auth
          if (
            task.has_secure_input ||
            (task.pending_inputs || []).length > 0 ||
            ['AUTH_EXPIRED', 'CHECKPOINT_REQUIRED', 'PROXY_ERROR'].includes(task.error_code || '')
          ) {
            continue;
          }
          if (validFollowups.some((v) => v.task.id === task.id)) continue;
          validFollowups.push({
            task,
            member: task.account_name,
            reason: String(f.reason || '队长纠偏').trim().slice(0, 80),
            prompt: String(f.prompt).trim(),
          });
        }

        const nextLog = [
          ...(curCs.review_log || []),
          {
            round,
            note: reviewNote,
            actions: validFollowups.map((v) => ({ member: v.member, reason: v.reason, prompt: v.prompt })),
            at: nowIso(),
          },
        ];

        this._patchCaptainState(batchId, {
          captain_session_id: revRes.session_id || curCs.captain_session_id,
          review_log: nextLog,
          status_message:
            validFollowups.length > 0
              ? `队长第 ${round} 轮向 ${validFollowups.map((v) => v.member).join('、')} 下发了自动纠偏指令，执行中…`
              : `队长第 ${round} 轮巡检通过，准备生成最终总报告…`,
        });

        if (validFollowups.length === 0) break;

        // Execute Captain's targeted follow-ups (sequentially in single-account multi-role mode; concurrently otherwise)
        const extras = this.batchExtras?.get(batchId) || { expectMedia: false, attachments: [] };
        await this._runWithConcurrency(
          validFollowups,
          curCs.single_account_multi_role ? 1 : 0,
          (v) => {
            const latestTask = this.store.getTask(v.task.id);
            const nextTurns = [
              ...this._ensureTurns(latestTask),
              { role: 'user', text: `[队长追问] ${v.prompt}`, at: nowIso() },
            ];
            this.store.updateTask(latestTask.id, {
              turns: nextTurns,
              choices: [],
              status: 'queued',
              error_code: null,
              error_message: null,
            });
            const execTask = {
              ...this.store.getTask(latestTask.id),
              prompt: v.prompt,
              override_session_id: latestTask.session_id,
              override_attachments: [],
              override_expect_media: Boolean(extras.expectMedia),
              preserve_history: true,
            };
            return this._executeTask(curBatch, execTask);
          }
        );
      } catch (err) {
        const prevLog = (this.store.getBatch(batchId)?.captain_state?.review_log) || [];
        this._patchCaptainState(batchId, {
          review_log: [...prevLog, { round, note: `巡检跳过（${err.message}）`, actions: [], at: nowIso() }],
        });
        break;
      }
    }
  }

  async resynthesizeCaptainBatch(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch || (!batch.captain_account_id && batch.mode !== 'captain')) throw new Error('该批次尚未绑定队长');
    const promise = this._runCaptainSynthesize(batchId);
    this.activeBatchPromises.set(batchId, promise);
    promise.finally(() => this.activeBatchPromises.delete(batchId));
    return this.store.getBatch(batchId);
  }

  async _runCaptainSynthesize(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch || (!batch.captain_account_id && batch.mode !== 'captain')) return;
    const cs = batch.captain_state || {};

    this._patchCaptainState(batchId, {
      phase: 'synthesizing',
      status_message: `队长「${cs.captain_name}」正在验收全员交付、评选优胜并撰写总报告…`,
    });

    const finalDigest = (batch.tasks || []).map((t) => ({
      task_id: t.id,
      account_id: t.account_id,
      member: t.account_name,
      role: t.item_text,
      status: t.status,
      duration_sec: t.duration_ms ? Number((t.duration_ms / 1000).toFixed(1)) : null,
      reply: String(t.reply_text || t.error_message || '').slice(0, 1400),
      media_files: (t.media || []).map((m) => m.filename).filter(Boolean),
      needs_human: Boolean(t.has_secure_input || (t.pending_inputs || []).length > 0),
    }));

    const synthPrompt = [
      `所有队员已执行完毕，以下是最终交付汇总：`,
      '',
      '```json',
      JSON.stringify(finalDigest, null, 2),
      '```',
      '',
      `请队长为老板出具最终验收总报告，并对每位队员打分（0-100），选出最值得采纳的最多 3 名队员（adopt: true）。`,
      `仅输出一个 JSON 对象：`,
      '```json',
      '{',
      '  "verdict": "一句话总验收结论（例如：全员达标 / 部分受平台限制）",',
      '  "report_markdown": "给老板看的精炼中文总报告（可用要点或表格总结统筹命名、每位队员结果、关键亮点或受阻原因）",',
      '  "rankings": [',
      '    { "member": "01", "score": 95, "note": "一句话评语", "adopt": true }',
      '  ]',
      '}',
      '```',
    ].join('\n');

    try {
      const synRes = await this._callCaptain(batchId, batch.captain_account_id, synthPrompt, {
        sessionId: cs.captain_session_id,
        stageLabel: '汇总验收与评选',
      });
      const parsed = extractJsonObject(synRes.reply_text, ['report_markdown', 'rankings', 'verdict']);
      const verdict = String(parsed?.verdict || '验收完成').trim();
      const reportMd = String(parsed?.report_markdown || '').trim() || synRes.reply_text.trim();
      const rawRankings = Array.isArray(parsed?.rankings) ? parsed.rankings : [];

      const rankings = [];
      const seenTaskIds = new Set();
      for (const r of rawRankings) {
        if (!r || typeof r !== 'object') continue;
        const task = this._matchTaskMember(r, batch.tasks || []);
        if (!task || seenTaskIds.has(task.id)) continue;
        seenTaskIds.add(task.id);
        rankings.push({
          task_id: task.id,
          member: task.account_name,
          score: Number.isFinite(Number(r.score)) ? Math.max(0, Math.min(100, Math.round(Number(r.score)))) : null,
          note: String(r.note || '').trim(),
          _wantAdopt: r.adopt === true,
          _completed: task.status === 'completed',
          adopt: false,
        });
      }
      rankings.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
      let adoptedCount = 0;
      for (const item of rankings) {
        if (item._wantAdopt && item._completed && adoptedCount < 3) {
          item.adopt = true;
          adoptedCount += 1;
          this.store.updateTask(item.task_id, { starred: true });
        }
        delete item._wantAdopt;
        delete item._completed;
      }

      this._patchCaptainState(batchId, {
        phase: 'completed',
        captain_session_id: synRes.session_id || cs.captain_session_id,
        verdict,
        report_markdown: reportMd,
        rankings,
        status_message: `队长「${cs.captain_name}」验收完成：${verdict}`,
        error: null,
      });
    } catch (err) {
      this._patchCaptainState(batchId, {
        phase: 'completed',
        verdict: '队员已完成（队长总报告生成失败，可点击重新汇总）',
        error: err.message,
        status_message: `队员已交付，队长汇总遇到错误：${err.message}`,
      });
    }
  }

  async waitForBatch(batchId, timeoutMs = 600_000) {
    const p = this.activeBatchPromises.get(batchId);
    if (!p) return this.store.getBatch(batchId);
    let timer;
    try {
      await Promise.race([
        p,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('等待批次完成超时')), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return this.store.getBatch(batchId);
  }

  cancelBatch(batchId) {
    this.cancelledBatches.add(batchId);
    const batch = this.store.getBatch(batchId);
    if (!batch) return null;
    for (const t of batch.tasks) {
      if (t.status === 'queued') {
        this.store.updateTask(t.id, {
          status: 'cancelled',
          error_code: 'CANCELLED',
          error_message: '已被用户取消',
          finished_at: nowIso(),
        });
      }
    }
    const updated = this.store.syncBatchCounters(batchId);
    this.events?.emit('batch.updated', { batch: updated });
    return updated;
  }

  async retryFailed(batchId) {
    const batch = this.store.getBatch(batchId);
    if (!batch) throw new Error('批次不存在');
    const failed = batch.tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled');
    if (failed.length === 0) return batch;

    this.cancelledBatches.delete(batchId);
    const retriedIds = new Set();
    for (const t of failed) {
      this.cancelledTasks.delete(t.id);
      retriedIds.add(t.id);
      this.store.updateTask(t.id, {
        status: 'queued',
        error_code: null,
        error_message: null,
        reply_text: '',
        media: [],
        commentary: [],
        started_at: null,
        finished_at: null,
        duration_ms: null,
      });
    }
    const refreshed = this.store.syncBatchCounters(batchId);
    const poolIds = batch.target_account_ids.length
      ? batch.target_account_ids
      : this._eligibleAccounts(null).map((a) => a.id);

    const promise = this._runBatch(batchId, poolIds, { onlyTaskIds: retriedIds });
    this.activeBatchPromises.set(batchId, promise);
    promise.finally(() => {
      if (this.activeBatchPromises.get(batchId) === promise) {
        this.activeBatchPromises.delete(batchId);
      }
    });
    return refreshed;
  }

  /**
   * Follow up / correct a single task in its existing isolated session (keeps context + multi-turn history),
   * or rerun it fresh with an optional revised prompt without touching other tasks in the batch.
   */
  async adjustSingleTask(taskId, { prompt, keepSession = true, attachments = [], expectMedia = false } = {}) {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('任务不存在');
    const batch = this.store.getBatch(task.batch_id);
    if (!batch) throw new Error('所属批次不存在');

    const savedAttachments = this._saveAttachments(batch.id, attachments);
    const hasAtt = savedAttachments.length > 0;
    const nextPrompt =
      String(prompt || '').trim() || (hasAtt ? '请结合我新上传的附件继续处理并回复。' : task.prompt);
    const targetSessionId = keepSession ? task.session_id || null : null;

    this.cancelledTasks.delete(task.id);
    const prevTurns = keepSession ? this._ensureTurns(task) : [];
    const userTurnText = savedAttachments.length
      ? `${nextPrompt}\n[已附文件：${savedAttachments.map((a) => a.filename).join('、')}]`
      : nextPrompt;
    const nextTurns = [...prevTurns, { role: 'user', text: userTurnText, at: nowIso() }];

    this.store.updateTask(task.id, {
      prompt: keepSession ? task.prompt : nextPrompt,
      turns: nextTurns,
      choices: [],
      status: 'queued',
      error_code: null,
      error_message: null,
      started_at: null,
      finished_at: null,
      duration_ms: null,
    });
    this.store.syncBatchCounters(batch.id);
    this.events?.emit('task.updated', { batch_id: batch.id, task: this.store.getTask(task.id) });

    const execTask = {
      ...this.store.getTask(task.id),
      prompt: nextPrompt,
      override_session_id: targetSessionId,
      override_attachments: savedAttachments,
      override_expect_media: Boolean(expectMedia),
      preserve_history: Boolean(keepSession),
    };
    const promise = this._executeTask(batch, execTask);
    this.activeBatchPromises.set(batch.id, promise);
    promise.finally(() => this.activeBatchPromises.delete(batch.id));
    return this.store.getTask(task.id);
  }

  /**
   * Batch group follow-up: send ONE unified reply (plus optional new attachments) concurrently
   * to multiple selected tasks in their existing isolated sessions!
   */
  async followupBatch(batchId, { taskIds = [], prompt = '', attachments = [], expectMedia = false } = {}) {
    const batch = this.store.getBatch(batchId);
    if (!batch) throw new Error('批次不存在');

    const savedAttachments = this._saveAttachments(batch.id, attachments);
    const cleanPrompt =
      String(prompt || '').trim() || (savedAttachments.length ? '请结合我新上传的附件继续处理并回复。' : '');
    if (!cleanPrompt) throw new Error('统一回复内容和附件不能同时为空');

    const wantedSet = Array.isArray(taskIds) && taskIds.length > 0 ? new Set(taskIds) : null;
    const targets = batch.tasks.filter((t) => {
      if (wantedSet && !wantedSet.has(t.id)) return false;
      return t.status !== 'running' && t.status !== 'queued';
    });
    if (targets.length === 0) {
      throw new Error('没有可追问的成员（请先勾选已完成或已暂停的卡片）');
    }

    this.cancelledBatches.delete(batchId);
    const userTurnText = savedAttachments.length
      ? `${cleanPrompt}\n[已附文件：${savedAttachments.map((a) => a.filename).join('、')}]`
      : cleanPrompt;

    const execTasks = targets.map((task) => {
      this.cancelledTasks.delete(task.id);
      const nextTurns = [...this._ensureTurns(task), { role: 'user', text: userTurnText, at: nowIso() }];
      this.store.updateTask(task.id, {
        turns: nextTurns,
        choices: [],
        status: 'queued',
        error_code: null,
        error_message: null,
        started_at: null,
        finished_at: null,
        duration_ms: null,
      });
      const refreshed = this.store.getTask(task.id);
      this.events?.emit('task.updated', { batch_id: batch.id, task: refreshed });
      return {
        ...refreshed,
        prompt: cleanPrompt,
        override_session_id: task.session_id || null,
        override_attachments: savedAttachments,
        override_expect_media: Boolean(expectMedia),
        preserve_history: true,
      };
    });

    const updatedBatch = this.store.syncBatchCounters(batch.id);
    this.events?.emit('batch.updated', { batch: updatedBatch });

    const promise = Promise.allSettled(execTasks.map((et) => this._executeTask(batch, et))).then(() => {
      const doneBatch = this.store.syncBatchCounters(batch.id);
      this.events?.emit('batch.updated', { batch: doneBatch });
    });
    this.activeBatchPromises.set(batch.id, promise);
    promise.finally(() => this.activeBatchPromises.delete(batch.id));
    return { dispatched: execTasks.length, batch: updatedBatch };
  }

  /**
   * Immediately stop ONE running task without affecting the rest of the batch.
   * Tears down the local polling loop AND sends chat.cancel to the cloud VM.
   */
  async cancelSingleTask(taskId) {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('任务不存在');
    this.cancelledTasks.add(task.id);

    const wasRunning = task.status === 'running';
    let droppedWorker = false;
    if (task.account_id && wasRunning) {
      droppedWorker = this.pool.dropAccountIfRunningTask(task.account_id, task.id);
      if (droppedWorker) {
        this.runningAccountIds.delete(task.account_id);
      }
    }

    const updated = this.store.updateTask(task.id, {
      status: 'cancelled',
      error_code: 'CANCELLED',
      error_message: '已手动中止此成员执行',
      finished_at: nowIso(),
    });
    const updatedBatch = this.store.syncBatchCounters(task.batch_id);
    this.events?.emit('task.updated', { batch_id: task.batch_id, task: updated });
    this.events?.emit('batch.updated', { batch: updatedBatch });

    if (task.account_id && wasRunning) {
      this.store.updateAccount(task.account_id, { status: 'online', status_detail: '就绪（已中止上一任务）' });
      this.events?.emit('account.updated', { account: this.store.getAccountPublic(task.account_id) });
      // Best-effort remote chat.cancel so the cloud VM stops burning tokens too
      try {
        const runtime = this.store.getAccountRuntime(task.account_id);
        if (runtime?.cookie) {
          this.pool
            .callAccount(
              runtime,
              'chat.cancel',
              { cookies: runtime.cookie, vm_id: runtime.vm_id, session_id: task.session_id || null },
              { timeoutMs: 12_000 }
            )
            .catch(() => {});
        }
      } catch {
        // ignore
      }
    }
    return updated;
  }

  /**
   * Pull background async updates (push reports, late media files, native option widgets)
   * from Meta Muse cloud VMs for one task or an entire batch.
   */
  async syncSingleTask(taskId, { wake = false } = {}) {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error('任务不存在');
    if (!task.session_id || !task.account_id) {
      return { updated: false, task, new_count: 0 };
    }
    const runtime = this.store.getAccountRuntime(task.account_id);
    if (!runtime?.cookie) return { updated: false, task, new_count: 0 };

    const taskMediaDir = path.join(this.mediaRoot, task.batch_id, task.id);
    const res = await this.pool.callAccount(
      runtime,
      'chat.sync_latest',
      {
        cookies: runtime.cookie,
        vm_id: runtime.vm_id,
        session_id: task.session_id,
        after_seq: task.last_seq || 0,
        wake,
        download_media: true,
        media_dir: taskMediaDir,
      },
      { timeoutMs: 25_000 }
    );

    if (res.vm_sleeping) {
      return { updated: false, sleeping: true, task, new_count: 0 };
    }

    const turns = this._ensureTurns(task);
    const seenTexts = new Set(
      turns
        .filter((x) => x.role === 'assistant' && x.text)
        .map((x) => x.text.trim())
    );
    const existingMedia = Array.isArray(task.media) ? [...task.media] : [];
    const seenFiles = new Set(existingMedia.map((m) => m.filename || m.path));
    const addedMedia = [];
    for (const m of res.media || []) {
      const key = m.filename || m.path;
      if (!key || seenFiles.has(key)) continue;
      seenFiles.add(key);
      const item = {
        ...m,
        url: m.filename ? `/api/media/${task.batch_id}/${task.id}/${encodeURIComponent(m.filename)}` : null,
      };
      existingMedia.push(item);
      addedMedia.push(item);
    }

    let newCount = 0;
    let latestReply = task.reply_text || '';
    for (const msg of res.new_messages || []) {
      const clean = String(msg.text || '').trim();
      if (!clean && !(msg.choices && msg.choices.length)) continue;
      if (clean && seenTexts.has(clean)) continue;
      if (clean) seenTexts.add(clean);
      turns.push({
        role: 'assistant',
        text: clean,
        choices: msg.choices || [],
        media: [],
        seq: msg.seq || null,
        push: true,
        at: nowIso(),
      });
      if (clean) latestReply = clean;
      newCount += 1;
    }

    const resolvedSet = new Set(Array.isArray(task.resolved_input_ids) ? task.resolved_input_ids : []);
    const freshPendingInputs = (Array.isArray(res.pending_inputs) ? res.pending_inputs : []).filter((c) => {
      const cid = c?.id || c?.page_url || '';
      return cid ? !resolvedSet.has(cid) : true;
    });
    const existingPendingInputs = (Array.isArray(task.pending_inputs) ? task.pending_inputs : []).filter((c) => {
      const cid = c?.id || c?.page_url || '';
      return cid ? !resolvedSet.has(cid) : true;
    });
    const mergedPendingInputs = [...existingPendingInputs];
    const seenCardKeys = new Set(mergedPendingInputs.map((c) => c?.id || c?.page_url || ''));
    for (const c of freshPendingInputs) {
      const k = c?.id || c?.page_url || '';
      if (!k || !seenCardKeys.has(k)) {
        if (k) seenCardKeys.add(k);
        mergedPendingInputs.push(c);
      }
    }

    const hasChoicesChange =
      Array.isArray(res.choices) &&
      res.choices.length > 0 &&
      JSON.stringify(res.choices) !== JSON.stringify(task.choices || []);
    const hasInputsChange = JSON.stringify(mergedPendingInputs) !== JSON.stringify(task.pending_inputs || []);
    const hasBrowserChange =
      Boolean(res.browser_state) &&
      JSON.stringify(res.browser_state) !== JSON.stringify(task.browser_state || null);
    const hasSeqChange = Number(res.max_seq || 0) > Number(task.last_seq || 0);
    const nextHasSecure = mergedPendingInputs.length > 0 || (Boolean(res.has_secure_input) && freshPendingInputs.length > 0);
    const hasSecureChange = nextHasSecure !== Boolean(task.has_secure_input);
    const recoveredFromPending = newCount > 0 && task.status !== 'completed';

    if (newCount > 0 || addedMedia.length > 0 || hasChoicesChange || hasInputsChange || hasBrowserChange || hasSeqChange || hasSecureChange) {
      const mergedCommentary = [...(task.commentary || [])];
      for (const c of res.commentary || []) {
        if (c && !mergedCommentary.includes(c)) mergedCommentary.push(c);
      }
      const patch = {
        turns,
        reply_text: latestReply,
        media: existingMedia,
        commentary: mergedCommentary,
        choices: res.choices?.length ? res.choices : task.choices || [],
        pending_inputs: mergedPendingInputs,
        browser_state: res.browser_state || task.browser_state || null,
        has_secure_input: nextHasSecure,
        last_seq: Math.max(Number(task.last_seq || 0), Number(res.max_seq || 0)) || task.last_seq,
      };
      if (recoveredFromPending) {
        patch.status = 'completed';
        patch.error_code = null;
        patch.error_message = null;
        patch.finished_at = nowIso();
      }
      const updated = this.store.updateTask(task.id, patch);
      this.events?.emit('task.updated', { batch_id: task.batch_id, task: updated });
      if (recoveredFromPending) {
        const b = this.store.syncBatchCounters(task.batch_id);
        this.events?.emit('batch.updated', { batch: b });
      }
      return {
        updated: true,
        task: updated,
        new_count: newCount,
        added_media: addedMedia.length,
        choices_found: (res.choices || []).length,
        inputs_found: (res.pending_inputs || []).length,
      };
    }
    return { updated: false, task, new_count: 0 };
  }

  async syncBatchLatest(batchId, { taskIds = [] } = {}) {
    const batch = this.store.getBatch(batchId);
    if (!batch) throw new Error('批次不存在');
    const wantedSet = Array.isArray(taskIds) && taskIds.length > 0 ? new Set(taskIds) : null;
    const targets = batch.tasks.filter(
      (t) => t.session_id && t.account_id && t.status !== 'running' && (!wantedSet || wantedSet.has(t.id))
    );
    const concurrency = 6;
    let cursor = 0;
    const results = [];
    const workers = Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
      while (cursor < targets.length) {
        const t = targets[cursor++];
        try {
          const r = await this.syncSingleTask(t.id, { wake: false });
          results.push({ ok: true, task_id: t.id, account_name: t.account_name, ...r });
        } catch (err) {
          results.push({ ok: false, task_id: t.id, account_name: t.account_name, error: err.message });
        }
      }
    });
    await Promise.all(workers);
    const refreshedBatch = this.store.syncBatchCounters(batchId);
    this.events?.emit('batch.updated', { batch: refreshedBatch });
    return {
      synced: targets.length,
      updated_tasks: results.filter((r) => r.updated).length,
      new_messages: results.reduce((s, r) => s + (r.new_count || 0), 0),
      choices_found: results.filter((r) => (r.choices_found || 0) > 0).length,
      batch: refreshedBatch,
    };
  }

  async _runBatch(batchId, poolAccountIds, { onlyTaskIds = null } = {}) {
    const batch = this.store.getBatch(batchId);
    if (!batch) return;

    const queued = batch.tasks.filter(
      (t) => t.status === 'queued' && (!onlyTaskIds || onlyTaskIds.has(t.id))
    );
    if (queued.length === 0) return;

    const extras = this.batchExtras?.get(batchId) || {};
    const staggerSec = extras.staggerSeconds || 0;
    const maxConc = extras.maxConcurrency || 0;
    if (batch.mode === 'shard') {
      // Dynamic work-stealing queue across all selected accounts:
      // 1) Validate account health BEFORE taking a task (so a tripped account never swallows a queued task).
      // 2) If maxConc < poolAccountIds.length and an active account trips checkpoint, standby healthy accounts step in.
      // 3) If ALL selected accounts become unusable, mark leftover queued tasks failed so the batch never hangs forever.
      let cursor = 0;
      const takeNext = () => (cursor < queued.length ? queued[cursor++] : null);
      const isAccountUsable = (acc) =>
        Boolean(
          acc &&
            acc.enabled &&
            acc.has_cookie &&
            !acc.proxy_missing &&
            acc.status !== 'checkpoint_required' &&
            acc.status !== 'auth_expired'
        );

      const slotCount = maxConc > 0 && maxConc < poolAccountIds.length ? maxConc : poolAccountIds.length;
      const initialPool = poolAccountIds.slice(0, slotCount);
      const standbyPool = poolAccountIds.slice(slotCount);

      const runSlot = async (initialAccountId, workerIdx) => {
        let accountId = initialAccountId;
        let firstTask = true;
        while (!this.cancelledBatches.has(batchId) && cursor < queued.length) {
          let acc = this.store.getAccountPublic(accountId);
          while (!isAccountUsable(acc) && standbyPool.length > 0) {
            accountId = standbyPool.shift();
            acc = this.store.getAccountPublic(accountId);
          }
          if (!isAccountUsable(acc)) break;

          const task = takeNext();
          if (!task) break;
          if (task.account_id !== accountId) {
            this.store.updateTask(task.id, { account_id: accountId, account_name: acc.name });
          }
          if (firstTask && staggerSec > 0 && workerIdx > 0) {
            firstTask = false;
            await this._staggerDelay(batchId, { ...task, account_id: accountId }, workerIdx, staggerSec);
          }
          firstTask = false;
          await this._executeTask(batch, { ...task, account_id: accountId, account_name: acc.name });
        }
      };

      const workers = initialPool.map((accId, workerIdx) => runSlot(accId, workerIdx));
      await Promise.allSettled(workers);

      // Fail any leftover queued tasks that could not be claimed because every account tripped or was disabled
      if (!this.cancelledBatches.has(batchId)) {
        for (const t of queued) {
          const cur = this.store.getTask(t.id);
          if (cur && cur.status === 'queued') {
            this.store.updateTask(t.id, {
              status: 'failed',
              error_code: 'NO_HEALTHY_ACCOUNT',
              error_message: '所有已选执行成员均已熔断或不可用，剩余分片任务已终止',
              finished_at: nowIso(),
            });
            this.events?.emit('task.updated', { batch_id: batchId, task: this.store.getTask(t.id) });
          }
        }
      }
    } else {
      // Broadcast or least_busy: run tasks across their assigned distinct accounts (with optional concurrency cap & stagger)
      await this._runWithConcurrency(queued, maxConc, async (task, idx) => {
        if (staggerSec > 0 && idx > 0) await this._staggerDelay(batchId, task, maxConc > 0 ? idx % maxConc : idx, staggerSec);
        return this._executeTask(batch, task);
      });
    }

    const finalBatch = this.store.syncBatchCounters(batchId);
    this.events?.emit('batch.updated', { batch: finalBatch });
  }

  async _executeTask(batch, task) {
    if (this.cancelledBatches.has(batch.id) || this.cancelledTasks.has(task.id)) {
      this.store.updateTask(task.id, { status: 'cancelled', error_code: 'CANCELLED', error_message: '已取消', finished_at: nowIso() });
      this.store.syncBatchCounters(batch.id);
      return;
    }

    // Atomic state claim: prevents concurrent batch loops or retryFailed() from ever executing the same task twice
    if (!this.store.claimQueuedTask(task.id)) {
      return;
    }

    const startedMs = Date.now();
    let runtime;
    try {
      runtime = this.store.getAccountRuntime(task.account_id);
      if (!runtime || !runtime.cookie) {
        throw Object.assign(new Error('账号缺少有效 Cookie'), { code: 'AUTH_EXPIRED' });
      }
    } catch (err) {
      this.store.updateTask(task.id, {
        status: 'failed',
        error_code: err.code || 'ACCOUNT_ERROR',
        error_message: err.message,
        finished_at: nowIso(),
        duration_ms: 0,
      });
      this.store.syncBatchCounters(batch.id);
      return;
    }

    this.runningAccountIds.add(runtime.id);
    this.store.updateAccount(runtime.id, { status: 'busy', status_detail: `执行批次 ${batch.title}` });
    this.events?.emit('task.updated', { batch_id: batch.id, task: this.store.getTask(task.id) });
    this.events?.emit('account.updated', { account: this.store.getAccountPublic(runtime.id) });

    const taskMediaDir = path.join(this.mediaRoot, batch.id, task.id);
    const extras = this.batchExtras?.get(batch.id) || { expectMedia: false, attachments: [] };
    const useAttachments =
      Array.isArray(task.override_attachments) ? task.override_attachments : extras.attachments || [];
    const useExpectMedia =
      task.override_expect_media !== undefined ? Boolean(task.override_expect_media) : Boolean(extras.expectMedia);

    try {
      const res = await this.pool.callAccount(
        runtime,
        'chat.send',
        {
          cookies: runtime.cookie,
          vm_id: runtime.vm_id,
          node_id: runtime.node_id,
          prompt: task.prompt,
          session_id: task.override_session_id || null,
          use_isolated_thread: task.override_session_id ? false : batch.use_isolated_thread,
          thread_title: `[缪缪世家] ${batch.title}`.slice(0, 64),
          expect_media: useExpectMedia,
          attachments: useAttachments,
          wait_seconds: batch.wait_seconds,
          download_media: batch.download_media,
          media_dir: taskMediaDir,
        },
        {
          timeoutMs: (batch.wait_seconds + 90) * 1000,
          taskId: task.id,
          onProgress: (prog) => {
            if (prog.data?.session_id) {
              const cur = this.store.getTask(task.id);
              if (cur && !cur.session_id) {
                this.store.updateTask(task.id, { session_id: prog.data.session_id });
              }
            }
            this.events?.emit('task.progress', {
              batch_id: batch.id,
              task_id: task.id,
              account_id: runtime.id,
              stage: prog.stage,
              message: prog.message,
              data: prog.data || null,
            });
            if (prog.stage === 'approval_needed') {
              this.events?.emit('approvals.changed', { account_id: runtime.id, approval: prog.data?.approval || null });
            }
          },
        }
      );

      if (this.cancelledTasks.has(task.id)) return;

      // Attach local serving URLs for any downloaded artifacts
      const newMedia = (res.media || []).map((m) => ({
        ...m,
        url: m.filename ? `/api/media/${batch.id}/${task.id}/${encodeURIComponent(m.filename)}` : null,
      }));

      const latestDbTask = this.store.getTask(task.id);
      const mergedMedia = task.preserve_history ? [...(latestDbTask.media || [])] : [];
      const seenFiles = new Set(mergedMedia.map((m) => m.filename || m.path));
      for (const m of newMedia) {
        const k = m.filename || m.path;
        if (!k || !seenFiles.has(k)) {
          seenFiles.add(k);
          mergedMedia.push(m);
        }
      }

      const turns = task.preserve_history
        ? this._ensureTurns(latestDbTask)
        : [{ role: 'user', text: task.prompt, at: latestDbTask.created_at || nowIso() }];
      turns.push({
        role: 'assistant',
        text: res.reply_text || '',
        choices: res.choices || [],
        media: newMedia,
        commentary: res.commentary || [],
        seq: res.reply_seq || null,
        at: nowIso(),
      });

      this.store.updateTask(task.id, {
        status: 'completed',
        session_id: res.session_id || latestDbTask.session_id || null,
        reply_text: res.reply_text || '',
        commentary: res.commentary || [],
        choices: res.choices || [],
        pending_inputs: res.pending_inputs || [],
        browser_state: res.browser_state || latestDbTask.browser_state || null,
        has_secure_input: Boolean(res.has_secure_input || (res.pending_inputs || []).length > 0),
        last_seq: res.max_seq || res.reply_seq || latestDbTask.last_seq || null,
        turns,
        media: mergedMedia,
        finished_at: nowIso(),
        duration_ms: Date.now() - startedMs,
      });

      const nextQuota = runtime.quota ? { ...runtime.quota } : {};
      if (res.video_quota_exhausted) {
        nextQuota.video_limited = true;
        nextQuota.video_limited_at = nowIso();
      }
      this.store.updateAccount(runtime.id, {
        status: 'online',
        status_detail: res.video_quota_exhausted ? '就绪（本周视频额度已满）' : '就绪',
        vm_id: res.vm_id || runtime.vm_id,
        ...(res.video_quota_exhausted ? { quota: nextQuota } : {}),
        last_used_at: nowIso(),
      });
    } catch (err) {
      if (this.cancelledTasks.has(task.id)) return;
      const code = err.code || 'TASK_ERROR';
      const accStatus =
        code === 'CHECKPOINT_REQUIRED'
          ? 'checkpoint_required'
          : code === 'AUTH_EXPIRED'
            ? 'auth_expired'
            : code === 'PROXY_ERROR'
              ? 'proxy_error'
              : code === 'VM_UNAVAILABLE'
                ? 'vm_unavailable'
                : 'error';
      this.store.updateTask(task.id, {
        status: 'failed',
        error_code: code,
        error_message: err.message,
        finished_at: nowIso(),
        duration_ms: Date.now() - startedMs,
      });
      this.store.updateAccount(runtime.id, {
        status: accStatus,
        status_detail: err.message.slice(0, 180),
        last_used_at: nowIso(),
      });
    } finally {
      this.runningAccountIds.delete(runtime.id);
      const updatedTask = this.store.getTask(task.id);
      const updatedBatch = this.store.syncBatchCounters(batch.id);
      this.events?.emit('task.updated', { batch_id: batch.id, task: updatedTask });
      this.events?.emit('batch.updated', { batch: updatedBatch });
      this.events?.emit('account.updated', { account: this.store.getAccountPublic(runtime.id) });
    }
  }

  exportBatchMarkdown(batchId, { starredOnly = false } = {}) {
    const b = this.store.getBatch(batchId);
    if (!b) return null;
    const tasks = starredOnly ? (b.tasks || []).filter((t) => t.starred) : b.tasks || [];
    const lines = [
      `# ${b.title}${starredOnly ? '（⭐ 已采纳精华）' : ''}`,
      '',
      `- **批次 ID**: \`${b.id}\``,
      `- **派发模式**: \`${b.mode}\`${b.captain_state?.captain_name ? `（🎖 队长：${b.captain_state.captain_name}）` : ''}`,
      `- **状态**: \`${b.status}\`（成功 ${b.completed_tasks} / 失败 ${b.failed_tasks} / 总计 ${b.total_tasks}${starredOnly ? ` · 本次导出已采纳 ${tasks.length} 份` : ''}）`,
      `- **创建时间**: ${b.created_at}`,
      b.finished_at ? `- **完成时间**: ${b.finished_at}` : '',
      '',
      '---',
      '',
    ].filter((x) => x !== null);

    if (b.captain_state?.report_markdown) {
      lines.push(`## 🎖 队长总汇报（${b.captain_state.captain_name || '队长'}）`);
      if (b.captain_state.verdict) lines.push(`> **总验收结论**：${b.captain_state.verdict}`);
      lines.push('');
      lines.push(b.captain_state.report_markdown);
      if (Array.isArray(b.captain_state.rankings) && b.captain_state.rankings.length > 0) {
        lines.push('');
        lines.push('### 🏆 队长评分榜');
        for (const r of b.captain_state.rankings) {
          lines.push(`- ${r.adopt ? '⭐ ' : ''}**${r.member}**（${r.score ?? '-'} 分）：${r.note || ''}`);
        }
      }
      lines.push('');
      lines.push('---');
      lines.push('');
    }

    tasks.forEach((t, idx) => {
      lines.push(`## ${idx + 1}. ${t.starred ? '⭐ ' : ''}${t.account_name || t.account_id} ${t.item_text ? `— ${t.item_text}` : ''}`);
      lines.push(`- **状态**: \`${t.status}\` | **耗时**: ${t.duration_ms ? `${(t.duration_ms / 1000).toFixed(1)}s` : '-'}`);
      lines.push('');
      lines.push('**派发提示词：**');
      lines.push('');
      lines.push(`> ${t.prompt.replace(/\n/g, '\n> ')}`);
      lines.push('');
      if (t.status === 'completed') {
        lines.push('**返回结果：**');
        lines.push('');
        lines.push(t.reply_text || '_（无文本内容）_');
        if (t.media && t.media.length > 0) {
          lines.push('');
          lines.push('**产出文件：**');
          t.media.forEach((m) => {
            lines.push(`- \`${m.filename || m.path}\` (${m.kind}, ${m.bytes || 0} bytes)${m.local_path ? ` → ${m.local_path}` : ''}`);
          });
        }
      } else if (t.error_message) {
        lines.push(`**错误信息** (\`${t.error_code || 'ERROR'}\`): ${t.error_message}`);
      }
      lines.push('');
      lines.push('---');
      lines.push('');
    });

    return lines.join('\n');
  }
}
