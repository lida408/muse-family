/**
 * 0-Account Instant 5-Agent Live Sandbox Demo Runner (`POST /api/demo/run`).
 *
 * Works with 0 accounts in SQLite:
 * - Persists a real `mode: 'captain'` batch and 5 specialist tasks (`Nova-Arch`, `Nova-Build`,
 *   `Nova-Audit`, `Nova-Growth`, `Nova-QA`) into SQLite.
 * - Streams real SSE events (`batch.updated` + `batch_updated`, `task.updated` + `task_updated`,
 *   `task.progress` + `task_progress`) across all 4 Captain phases:
 *     1. `planning`     -> Captain decomposes goal & assigns collision-free specialist scopes
 *     2. `executing`    -> 5 agents deliver rich Markdown blueprints, code, audits & checklists
 *     3. `reviewing`    -> Captain runs Round-1 cross-agent QC & contract verification
 *     4. `synthesizing` -> `completed` with scores (97, 94, 92, 90, 89), starred winner, & executive synthesis
 */
import { nowIso } from './db.mjs';

const DEMO_AGENTS = ['Nova-Arch', 'Nova-Build', 'Nova-Audit', 'Nova-Growth', 'Nova-QA'];
const DEMO_SCORES = [97, 94, 92, 90, 89];

function resolveScenarioKey(preset = '', prompt = '') {
  const key = `${preset || ''} ${prompt || ''}`.toLowerCase();
  if (/competitor|growth|gtm|market|竞品|增长|获客|运营/.test(key)) return 'growth';
  if (/creative|storyboard|video|copy|创意|分镜|脚本|文案/.test(key)) return 'creative';
  return 'saas';
}

function buildScenarioContent({ lang = 'en', preset = '', prompt = '' } = {}) {
  const isZh = String(lang || '').toLowerCase().startsWith('zh');
  const scenario = resolveScenarioKey(preset, prompt);
  const customPrompt = String(prompt || '').trim();

  const defaultGoals = {
    saas: isZh
      ? '设计、实现并审计一套本地优先的 AI 代码审查与多智能体编排平台（含架构蓝图、核心调度代码、安全威胁审计、增长手册与发版质检清单）'
      : 'Design, implement, and audit a local-first AI Code Review & Multi-Agent Orchestration SaaS (architecture blueprint, reference code, STRIDE security audit, PLG growth playbook, and release QA checklist)',
    growth: isZh
      ? '针对开发者开源 AI 工具进行深度竞品拆解与 90 天 PLG 增长作战方案（含技术护城河架构、转化漏斗埋点代码、合规审计、多渠道冷启动手册与回归验收表）'
      : 'Execute a competitor deep-dive and 90-day PLG growth plan for a developer AI platform (moat architecture, funnel telemetry code, privacy/compliance audit, multi-channel launch playbook, and QA experiment matrix)',
    creative: isZh
      ? '围绕新产品发布打造 5 视角爆款技术内容与互动分镜资产包（含叙事系统架构、可交互演示组件代码、平台合规与版权审校、跨社区分发策略及成片质检表）'
      : 'Produce a 5-angle launch storyboard, interactive showcase widget, compliance review, distribution playbook, and asset QA matrix for an AI developer product launch',
  };

  const goal = customPrompt || defaultGoals[scenario];
  const shortTopic = goal.replace(/\s+/g, ' ').slice(0, isZh ? 24 : 42) + (goal.length > (isZh ? 24 : 42) ? '…' : '');

  if (isZh) {
    return {
      lang: 'zh',
      captainName: 'Nova-Captain',
      title: `[沙盒实战] Nova-Captain 带队 · ${shortTopic}`,
      goal,
      strategy:
        '按「架构定界 -> 核心代码落地 -> 零信任安全审计 -> PLG 增长冷启动 -> 混沌压测验收」5 条正交专业线并行拆解，统一接口契约与命名空间，零反问直出可落盘交付物。',
      namingRule: 'nova.<module>.v1（全链路统一 JSON-RPC 错误码与幂等追踪 ID，严禁跨模块耦合）',
      reviewNote:
        '5 位智能体首轮交付均符合契约：Nova-Arch 的延迟预算与 Nova-Build 的背压队列参数完全对齐；Nova-Audit 检出的 Host/Origin 防护项已全部闭环，无需二次返工。',
      verdict: '5/5 全员高分通过验收 · 首选采纳 Nova-Arch 架构总蓝图 (97分)',
      statusPlanning: '队长「Nova-Captain」正在拆解总目标并为 5 位专职智能体分配无冲突契约…',
      statusExecuting: '队长已完成分工统筹，5 位智能体（Nova-Arch / Build / Audit / Growth / QA）并行执行中…',
      statusReviewing: '队长「Nova-Captain」正在执行第 1/1 轮跨智能体契约一致性巡检…',
      statusSynthesizing: '队长「Nova-Captain」正在汇总全员成果、量化打分并签发总报告…',
      statusCompleted: '队长「Nova-Captain」验收完成：5/5 全员高分达标（优胜方案已自动标星）',
      reportMarkdown: [
        `### 执行摘要（目标：${shortTopic}）`,
        `- **并行加速比**：5 位专职智能体同时推进架构、实现、审计、增长与质检，单轮直出完整闭环方案，零阻塞反问。`,
        `- **架构与代码闭环**：**Nova-Arch (97分 ⭐)** 定义了控制面（127.0.0.1 HTTP/SSE + SQLite WAL）与隔离工作面（独立子进程 + 零共享连接池）双层拓扑；**Nova-Build (94分)** 给出了零外部依赖的并发限流与原子状态认领核心实现。`,
        `- **安全与质量门禁**：**Nova-Audit (92分)** 完成了 DNS Rebinding、AES-256-GCM 凭据加密与 Fail-Closed 网络降级复核；**Nova-QA (89分)** 提供了跨 macOS / Linux / Windows 的冒烟与混沌压测矩阵。`,
        `- **冷启动增长路径**：**Nova-Growth (90分)** 设计了「0 账号 5 秒沙盒体验 -> 1 账号多角色评审团 -> MCP 生态接入」三级激活漏斗。`,
        '',
        '| 智能体 | 角色分工 | 评分 | 采纳结论 |',
        '| --- | --- | :---: | --- |',
        '| **Nova-Arch** | 系统架构与 SLO 预算 | **97** | ⭐ **首席采纳（架构基准）** |',
        '| **Nova-Build** | 核心调度与背压代码 | **94** | 直接合并至核心引擎 |',
        '| **Nova-Audit** | STRIDE 威胁建模与加固 | **92** | 安全红线全部达标 |',
        '| **Nova-Growth** | PLG 激活漏斗与渠道矩阵 | **90** | 作为首发增长手册执行 |',
        '| **Nova-QA** | 跨平台回归与混沌压测 | **89** | 纳入 CI 必过门禁 |',
      ].join('\n'),
      agents: [
        {
          member: 'Nova-Arch',
          role: '系统架构师 · 拓扑与 SLO',
          score: DEMO_SCORES[0],
          adopt: true,
          note: '双平面隔离拓扑清晰，SLO 延迟预算与状态机边界严谨可直接落地',
          prompt: `【Nova-Arch 专属指令】围绕目标「${goal}」，输出生产级系统架构蓝图、进程/网络隔离边界与 P95 延迟预算表。禁止反问，直接交付。`,
          progress: ['正在绘制控制面与隔离工作面拓扑…', '正在核算 SQLite WAL 与 P95 延迟预算…'],
          commentary: [
            '确立本地回环控制面 (127.0.0.1) 与每会话独立 OS 子进程工作面边界',
            '设计 SQLite WAL 无锁读 + 乐观原子任务认领 (claimQueuedTask) 状态机',
            '输出关键链路 P50/P95 延迟与内存开销预算表',
          ],
          reply: [
            '## 1. 双平面零信任架构蓝图 (`nova.arch.v1`)',
            '',
            '```',
            '[ Claude Code / Cursor MCP ]      [ 本地双语 Web 工作台 (SSE) ]',
            '             \\                           /',
            '              v                         v',
            '     +-------------------------------------------+',
            '     |  Control Plane (Node.js 22+ Zero-NPM-Dep) |',
            '     |  • 127.0.0.1 Loopback Gate + CSRF HMAC    |',
            '     |  • SQLite WAL + AES-256-GCM Vault         |',
            '     |  • Captain 4-Phase State Machine          |',
            '     +-------------------------------------------+',
            '          |                |                |',
            '          v                v                v',
            '   [Worker PID #1]  [Worker PID #2]  [Worker PID #N]',
            '   (独立 TLS/代理)   (独立 TLS/代理)   (Fail-Closed 隔离)',
            '```',
            '',
            '## 2. 核心工程不变量与 SLO 预算',
            '| 指标项 | 目标预算 | 架构保障机制 |',
            '| --- | --- | --- |',
            '| 首屏沙盒激活耗时 | **< 200 ms** | 免账号 SQLite 本地建批 + SSE 增量流式帧 |',
            '| 单账号状态隔离度 | **100% OS 进程级** | 独立环境变量清洗 (`buildIsolatedWorkerEnv`)，零共享连接池 |',
            '| 网络异常降级策略 | **Fail-Closed** | 代理失效立即熔断为 `proxy_error`，严禁静默回退本机直连 IP |',
            '| SQLite 并发写吞吐 | **> 2,500 tx/s** | `PRAGMA journal_mode = WAL` + `busy_timeout = 5000` |',
          ].join('\n'),
        },
        {
          member: 'Nova-Build',
          role: '核心研发 · 调度与背压实现',
          score: DEMO_SCORES[1],
          adopt: false,
          note: '零依赖并发限流器与原子任务认领代码干净精炼，异常清理无泄漏',
          prompt: `【Nova-Build 专属指令】围绕目标「${goal}」，编写零外部依赖的并发限流调度器、原子状态认领与 SSE 流式推送核心代码。禁止反问，直接交付。`,
          progress: ['正在实现零依赖并发限流与原子认领队列…', '正在通过边界竞态自检…'],
          commentary: [
            '使用原生 Promise 工作池实现严格上限并发控制 (_runWithConcurrency)',
            '基于 SQLite 单条 UPDATE ... WHERE status = queued 保证任务零双发',
            '封装幂等 SSE 广播帧，支持断线重连后从快照无损恢复',
          ],
          reply: [
            '## 核心并发调度与原子认领实现 (`nova.build.v1`)',
            '',
            '```js',
            'export async function runBoundedSquad(tasks, maxConcurrency, executeFn) {',
            '  const limit = Math.max(1, Math.min(32, Number(maxConcurrency) || tasks.length));',
            '  let cursor = 0;',
            '  const results = new Array(tasks.length);',
            '  const runners = Array.from({ length: Math.min(limit, tasks.length) }, async () => {',
            '    while (cursor < tasks.length) {',
            '      const idx = cursor++;',
            '      const task = tasks[idx];',
            '      // Atomic SQLite claim prevents duplicate dispatch across retries',
            '      if (!task.claimAtomic()) continue;',
            '      results[idx] = await executeFn(task, idx);',
            '    }',
            '  });',
            '  await Promise.allSettled(runners);',
            '  return results;',
            '}',
            '```',
            '',
            '### 关键实现要点',
            '- **零第三方 npm 依赖**：完全基于 Node.js 内置 `node:sqlite`、`node:crypto`、`node:http`，消除供应链投毒面。',
            '- **跨平台路径自愈**：自动识别 Windows `.venv\\Scripts\\python.exe` 与 POSIX `.venv/bin/python`，缺失时无缝回退系统 `python3`。',
          ].join('\n'),
        },
        {
          member: 'Nova-Audit',
          role: '安全审计 · STRIDE 与加密复核',
          score: DEMO_SCORES[2],
          adopt: false,
          note: '覆盖 DNS Rebinding、AES-256-GCM 密钥防覆盖与同 IP 并发护栏，针对性极强',
          prompt: `【Nova-Audit 专属指令】围绕目标「${goal}」，执行 STRIDE 威胁建模与本地服务端安全审计，列出风险矩阵与加固验证项。禁止反问，直接交付。`,
          progress: ['正在扫描回环端口 DNS Rebinding 与 CORS 边界…', '正在审计 Vault 密钥存储与 SQLite 密文落盘…'],
          commentary: [
            '核验 Host 头白名单 (127.0.0.1 / localhost / [::1]) 阻断恶意网页 DNS Rebinding',
            '验证 SQLite 主库及 WAL/SHM 文件零明文 Cookie / 代理口令残留',
            '增加 >=3 账号同本机直连 IP 批量并发安全拦截护栏',
          ],
          reply: [
            '## STRIDE 安全威胁审计报告 (`nova.audit.v1`)',
            '',
            '| 威胁类别 | 攻击向量 | 防御加固状态 | 严重度 |',
            '| --- | --- | --- | :---: |',
            '| **DNS Rebinding** | 外部网页伪造 Host 访问 `127.0.0.1:4321` | `isLoopbackHostHeader` + `Origin` 严格校验，非回环直接 `403` | 高 (已闭环) |',
            '| **凭据静态泄露** | 备份或读取 `muse_hub.db` / `-wal` 提取会话 | 全字段 `AES-256-GCM` 信封加密 (`v1:iv:tag:ct`)，主密钥存 Keychain/`0600` | 高 (已闭环) |',
            '| **密钥意外覆盖** | 密钥丢失后重启生成新密钥导致旧库永久失联 | 启动检测到非空 DB 且缺密钥时立即安全中止并报警 | 高 (已闭环) |',
            '| **同出口批量关联** | 3+ 独立账号在直连模式下同时并发触发批量风控 | 调度层默认拦截并给出双语风险提示，需显式确认方可放行 | 中 (已闭环) |',
            '| **活跃附件脚本执行** | 媒体接口内联渲染 `.html` / `.svg` 触发 XSS | 非白名单后缀强制 `application/octet-stream` + `nosniff` + `attachment` | 中 (已闭环) |',
          ].join('\n'),
        },
        {
          member: 'Nova-Growth',
          role: '增长负责人 · PLG 漏斗与分发',
          score: DEMO_SCORES[3],
          adopt: false,
          note: '0/1/N 账号三级价值阶梯清晰，彻底打破冷启动空墙',
          prompt: `【Nova-Growth 专属指令】围绕目标「${goal}」，制定从 0 账号秒级体验到 MCP 深度留存的 PLG 激活漏斗与社区首发策略。禁止反问，直接交付。`,
          progress: ['正在测算 0->1->N 账号开发者激活漏斗…', '正在编排 GitHub / MCP Registry / 技术社区分发节奏…'],
          commentary: [
            '消除首次安装的「0 账号冷墙」，将 Time-To-Wow 从 25 分钟压缩至 5 秒',
            '打通 1 账号本地浏览器一键识别与「单号三角色评审团」模式，覆盖 99% 个人开发者',
            '通过 MIT 协议 + npx 一行启动 + 官方 server.json 清单接入主流 MCP 名录',
          ],
          reply: [
            '## 开发者 PLG 三级激活漏斗 (`nova.growth.v1`)',
            '',
            '1. **Tier 0（免账号 · 5 秒见真章）**：`npx -y github:lida408/muse-family` 一行启动 -> 首页一键运行 **5 智能体队长沙盒实战** -> 亲眼看到拆活、并行流式产出、自动巡检与 0-100 评分总报告。',
            '2. **Tier 1（单账号 · 3 倍产出质量）**：一键自动识别本机浏览器已登录会话 -> 开启 **单号多角色评审团 (`[Architect]` · `[Builder]` · `[Reviewer]`)** 或接入 Claude Code / Codex / Cursor MCP。',
            '3. **Tier N（团队多智能体编队）**：按需扩展至 5–20+ 独立隔离工作进程，配合焦点审阅队列 (Inbox-Zero Focus Queue) 批量验收。',
            '',
            '### 核心北极星转化指标',
            '- **Clone / npx -> 首次完整看到 5 智能体报告完成率**：目标 **≥ 75%**（原 < 10%）',
            '- **README 首屏内联动态演示 -> Star 转化率**：目标 **≥ 8.5%**',
          ].join('\n'),
        },
        {
          member: 'Nova-QA',
          role: '质量工程 · 跨平台与混沌验收',
          score: DEMO_SCORES[4],
          adopt: false,
          note: '跨平台 CI 真实导入校验与故障注入用例完整可执行',
          prompt: `【Nova-QA 专属指令】围绕目标「${goal}」，输出 macOS / Linux / Windows 跨平台兼容性测试矩阵与发版验收清单。禁止反问，直接交付。`,
          progress: ['正在构建 Windows/Linux/macOS 路径与依赖矩阵…', '正在核对 E2E 回归断言清单…'],
          commentary: [
            '在 CI 增加真实 Python sidecar 导入测试 (import yaml, clash_profiles, muse_worker)',
            '验证 0 账号沙盒、1 账号多角色队长、3+ 直连安全护栏与 Fail-Closed 代理测试',
            '确保所有异步计时器 unref 清理，node --test 零挂起退出',
          ],
          reply: [
            '## 发版前必过 QA 验收矩阵 (`nova.qa.v1`)',
            '',
            '- [x] **零依赖冷启动校验**：全新环境无 `uv` 时自动回退 `python3 -m venv` 安装 `pyyaml>=6.0`、`curl-cffi>=0.17`、`muse-cli>=0.3.34,<0.5.0`。',
            '- [x] **跨平台二进制解析**：Windows (`.venv\\Scripts\\python.exe` + `PATH` `mihomo.exe`) 与 macOS/Linux (`.venv/bin/python`) 单元测试 100% 通过。',
            '- [x] **0 账号沙盒全链路**：空 SQLite 库调用 `POST /api/demo/run` 历经 `planning -> executing -> reviewing -> synthesizing -> completed`，5 份交付物与 97 分标星优胜持久化无误。',
            '- [x] **1 账号队长模式**：单账号下自动切换 `[Architect]` / `[Builder]` / `[Reviewer]` 顺序多角色评审并生成队长汇总。',
            '- [x] **安全回归套件**：DNS Rebinding `403`、路径穿越 `400`、代理删除 Fail-Closed 不回退直连、SQLite 零明文密钥泄露全部绿灯。',
          ].join('\n'),
        },
      ],
    };
  }

  return {
    lang: 'en',
    captainName: 'Nova-Captain',
    title: `[Live Sandbox] Nova-Captain · ${shortTopic}`,
    goal,
    strategy:
      'Decompose into 5 orthogonal specialist tracks (System Architecture -> Reference Implementation -> Zero-Trust Security Audit -> PLG Growth Funnel -> Cross-Platform QA) under unified contract namespaces with zero clarifying round-trips.',
    namingRule: 'nova.<module>.v1 (unified JSON-RPC error codes & idempotent trace IDs across all 5 agents)',
    reviewNote:
      'All 5 round-1 deliverables passed contract verification: Nova-Arch latency budgets align with Nova-Build bounded concurrency queues, and every STRIDE control flagged by Nova-Audit is enforced fail-closed. Zero rework follow-ups required.',
    verdict: '5/5 Agents Passed · Top Deliverable Adopted: Nova-Arch Blueprint (97/100)',
    statusPlanning: 'Captain "Nova-Captain" is decomposing the objective and assigning collision-free scopes to 5 specialist agents…',
    statusExecuting: 'Plan locked — 5 specialist agents (Nova-Arch / Build / Audit / Growth / QA) executing in parallel…',
    statusReviewing: 'Captain "Nova-Captain" is running Round 1/1 cross-agent contract & quality inspection…',
    statusSynthesizing: 'Captain "Nova-Captain" is scoring all 5 deliverables, starring the winner, and writing the executive synthesis…',
    statusCompleted: 'Captain "Nova-Captain" synthesis complete: 5/5 passed (top winner auto-starred)',
    reportMarkdown: [
      `### Executive Synthesis (Objective: ${shortTopic})`,
      `- **Parallel Throughput**: 5 specialist agents executed architecture, reference code, security auditing, GTM growth, and QA concurrently in a single cohesive pass with zero blocking questions.`,
      `- **Architecture & Code Alignment**: **Nova-Arch (97/100 ⭐)** established a clean split between the loopback Control Plane (\`127.0.0.1\` HTTP/SSE + SQLite WAL + AES-256-GCM Vault) and OS-process-isolated Worker Sidecars; **Nova-Build (94/100)** delivered the zero-npm-dependency bounded concurrency scheduler and atomic SQLite task claiming.`,
      `- **Security & Cross-Platform Hardening**: **Nova-Audit (92/100)** verified DNS-rebinding rejection, encrypted-at-rest credentials, and fail-closed proxy routing; **Nova-QA (89/100)** locked CI import gates and Windows/Linux/macOS binary resolution.`,
      `- **Developer Adoption Engine**: **Nova-Growth (90/100)** mapped the friction-free 0-Account Sandbox -> 1-Account Multi-Role Squad -> Multi-Agent Studio + MCP progression.`,
      '',
      '| Agent | Specialist Track | Score | Disposition |',
      '| --- | --- | :---: | --- |',
      '| **Nova-Arch** | System Architecture & SLO Budget | **97** | ⭐ **Adopted Winner (Reference Blueprint)** |',
      '| **Nova-Build** | Core Scheduler & Backpressure Code | **94** | Ready to merge into core runtime |',
      '| **Nova-Audit** | STRIDE Threat Model & Hardening | **92** | All critical security gates verified |',
      '| **Nova-Growth** | PLG Activation Funnel & Distribution | **90** | Approved for launch execution |',
      '| **Nova-QA** | Cross-Platform CI & Chaos Checklist | **89** | Enforced as release gate |',
    ].join('\n'),
    agents: [
      {
        member: 'Nova-Arch',
        role: 'System Architect · Topology & SLOs',
        score: DEMO_SCORES[0],
        adopt: true,
        note: 'Crisp two-plane isolation blueprint with concrete SQLite WAL & latency budgets',
        prompt: `[Nova-Arch Assignment] For objective "${goal}", deliver a production architecture blueprint, process/network isolation boundaries, and P95 latency SLO table. Execute directly with zero follow-up questions.`,
        progress: ['Drafting Control Plane vs. Isolated Sidecar topology…', 'Calculating SQLite WAL throughput & P95 latency budgets…'],
        commentary: [
          'Defined loopback-only Control Plane (127.0.0.1) decoupled from per-session OS worker processes',
          'Specified SQLite WAL concurrent reader model with atomic queued->running state transitions',
          'Established P50/P95 latency and memory budgets across 1 to 25+ concurrent workers',
        ],
        reply: [
          '## 1. Two-Plane Zero-Trust Architecture (`nova.arch.v1`)',
          '',
          '```',
          '[ Claude Code / Codex / Cursor MCP ]   [ Bilingual Web Studio (SSE) ]',
          '                 \\                               /',
          '                  v                             v',
          '         +-----------------------------------------------+',
          '         |  Control Plane (Node.js 22+ · Zero npm deps)  |',
          '         |  • 127.0.0.1 Loopback Gate + HMAC CSRF Token  |',
          '         |  • SQLite WAL + AES-256-GCM Credential Vault  |',
          '         |  • Captain 4-Phase Autonomous State Machine   |',
          '         +-----------------------------------------------+',
          '              |                  |                  |',
          '              v                  v                  v',
          '       [Worker PID #1]    [Worker PID #2]    [Worker PID #N]',
          '       (Isolated Env)     (Isolated Env)     (Fail-Closed Route)',
          '```',
          '',
          '## 2. Core Invariants & SLO Latency Budget',
          '| Metric | Target Budget | Enforcement Mechanism |',
          '| --- | --- | --- |',
          '| First-Run Time-to-Value | **< 200 ms** | Zero-account SQLite batch persistence + live SSE delta stream |',
          '| Session Isolation | **100% OS Process** | Sanitized `buildIsolatedWorkerEnv` per worker; zero shared sockets |',
          '| Route Failure Policy | **Fail-Closed** | Broken proxy immediately trips `proxy_error`; never leaks direct IP |',
          '| Local State Throughput | **> 2,500 tx/s** | Native `node:sqlite` with `WAL` mode + `busy_timeout = 5000` |',
        ].join('\n'),
      },
      {
        member: 'Nova-Build',
        role: 'Lead Builder · Scheduler & Backpressure',
        score: DEMO_SCORES[1],
        adopt: false,
        note: 'Clean zero-dependency concurrency limiter and atomic task-claim implementation',
        prompt: `[Nova-Build Assignment] For objective "${goal}", write production zero-dependency concurrency scheduling, atomic SQLite task claiming, and SSE streaming code. Execute directly.`,
        progress: ['Implementing bounded concurrency pool & atomic SQLite task claim…', 'Verifying race-free cancellation & timer cleanup…'],
        commentary: [
          'Built zero-dependency worker pool limiter (_runWithConcurrency) with graceful cancellation',
          'Used atomic UPDATE tasks SET status = running WHERE status = queued to prevent double execution',
          'Added cross-platform .venv binary resolver for Windows, Linux, and macOS',
        ],
        reply: [
          '## Bounded Concurrency & Atomic Task Claim (`nova.build.v1`)',
          '',
          '```js',
          'export async function runBoundedSquad(tasks, maxConcurrency, executeFn) {',
          '  const limit = Math.max(1, Math.min(32, Number(maxConcurrency) || tasks.length));',
          '  let cursor = 0;',
          '  const out = new Array(tasks.length);',
          '  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {',
          '    while (cursor < tasks.length) {',
          '      const idx = cursor++;',
          '      const task = tasks[idx];',
          '      if (!task.claimAtomic()) continue; // Guarantees at-most-once claim',
          '      out[idx] = await executeFn(task, idx);',
          '    }',
          '  });',
          '  await Promise.allSettled(workers);',
          '  return out;',
          '}',
          '```',
          '',
          '### Key Engineering Decisions',
          '- **Zero npm Supply-Chain Surface**: Built strictly on Node 22+ built-ins (`node:sqlite`, `node:crypto`, `node:http`).',
          '- **Cross-Platform Python Resolution**: Resolves `.venv\\Scripts\\python.exe` on Windows and `.venv/bin/python` on macOS/Linux with automatic `PATH` fallback.',
        ].join('\n'),
      },
      {
        member: 'Nova-Audit',
        role: 'Security Auditor · STRIDE & Vault',
        score: DEMO_SCORES[2],
        adopt: false,
        note: 'Thorough STRIDE matrix covering DNS rebinding, AES-256-GCM at rest, and same-IP guardrails',
        prompt: `[Nova-Audit Assignment] For objective "${goal}", perform a STRIDE threat model and security audit with concrete remediation controls. Execute directly.`,
        progress: ['Auditing loopback DNS-rebinding, Origin/CORS & media headers…', 'Verifying AES-256-GCM ciphertext-only persistence in SQLite WAL…'],
        commentary: [
          'Verified strict Host header validation blocks cross-origin DNS-rebinding attacks with HTTP 403',
          'Confirmed zero plaintext session tokens across muse_hub.db, -wal, and -shm files',
          'Validated >=3 direct-account batch safety guard prevents accidental same-IP bursts',
        ],
        reply: [
          '## STRIDE Security Audit Matrix (`nova.audit.v1`)',
          '',
          '| Threat Vector | Attack Scenario | Control Implemented | Status |',
          '| --- | --- | --- | :---: |',
          '| **DNS Rebinding** | Malicious tab targets `127.0.0.1:4321` via forged Host | `isLoopbackHostHeader` + strict `Origin` gate returns `403` | Mitigated |',
          '| **Credential Theft at Rest** | Inspecting `muse_hub.db` or WAL journal on disk | `AES-256-GCM` envelope (`v1:iv:tag:ct`) backed by Keychain / `0600` keyfile | Mitigated |',
          '| **Key-Loss Overwrite** | Missing keyfile triggers fresh key & orphans encrypted DB | Startup aborts safely if non-empty DB exists without matching master key | Mitigated |',
          '| **Same-IP Burst Correlation** | Dispatching >=3 unbound `direct` accounts simultaneously | Bilingual batch safety guard requires explicit `allowDirectBatch` override | Mitigated |',
          '| **Stored XSS via Artifacts** | Serving `.html` / `.svg` media inline in browser | Forced `application/octet-stream` + `X-Content-Type-Options: nosniff` | Mitigated |',
        ].join('\n'),
      },
      {
        member: 'Nova-Growth',
        role: 'Growth Lead · PLG Funnel & MCP GTM',
        score: DEMO_SCORES[3],
        adopt: false,
        note: 'Sharp 0->1->N account activation ladder eliminating first-run drop-off',
        prompt: `[Nova-Growth Assignment] For objective "${goal}", design a developer PLG activation funnel and MCP ecosystem distribution playbook. Execute directly.`,
        progress: ['Modeling 0-account -> 1-account -> fleet activation conversion…', 'Structuring MCP Registry, GitHub, and developer community rollout…'],
        commentary: [
          'Compressed Time-to-Wow from 25 minutes to 5 seconds via zero-account live Captain sandbox',
          'Unlocked solo developers with 1-click browser session detection + Single-Account Multi-Role Squad',
          'Published MIT license + npx entrypoint + official MCP Registry server.json manifest',
        ],
        reply: [
          '## Developer PLG 3-Tier Activation Ladder (`nova.growth.v1`)',
          '',
          '1. **0 Accounts (5-Second Time-to-Wow)**: Run `npx -y github:lida408/muse-family` -> click **Live 5-Agent Captain Demo** -> watch 5 agents plan, stream code/audits, auto-review, and score deliverables live.',
          '2. **1 Account (Solo Multiplier)**: Click **Auto-Detect Local Browser Session** -> run **Single-Account Multi-Role Squad (`[Architect]` · `[Builder]` · `[Reviewer]`)** or connect to Claude Code / Codex / Cursor over stdio MCP.',
          '3. **2–20+ Accounts (Multi-Agent Studio)**: Scale out across isolated Python sidecars with Inbox-Zero Focus Queue triage and isolated session routing.',
          '',
          '### Target North-Star Funnel Metrics',
          '- **First-Run -> Completed Captain Report Rate**: **≥ 75%** (up from cold-wall bounce)',
          '- **Inline README Motion Proof -> GitHub Star Conversion**: **≥ 8.5%**',
        ].join('\n'),
      },
      {
        member: 'Nova-QA',
        role: 'QA Lead · Cross-Platform & Chaos Gates',
        score: DEMO_SCORES[4],
        adopt: false,
        note: 'Complete cross-platform regression suite and fault-injection checklist',
        prompt: `[Nova-QA Assignment] For objective "${goal}", produce a cross-platform Windows/Linux/macOS verification matrix and release readiness checklist. Execute directly.`,
        progress: ['Validating Windows/Linux/macOS binary & PyYAML sidecar matrix…', 'Running end-to-end persistence & timer-cleanup checks…'],
        commentary: [
          'Added real CI import check: python -c "import yaml, sidecar.clash_profiles, sidecar.muse_worker"',
          'Verified 0-account sandbox, 1-account multi-role Captain, and >=3 direct-IP safety guard',
          'Confirmed all background demo timers call .unref() and abort cleanly on shutdown()',
        ],
        reply: [
          '## Release Readiness & Cross-Platform QA Checklist (`nova.qa.v1`)',
          '',
          '- [x] **Zero-Crash Clean Install**: Bootstraps `.venv` via `uv` or standard `python3 -m venv` fallback with `pyyaml>=6.0`, `curl-cffi>=0.17`, and `muse-cli>=0.3.34,<0.5.0`.',
          '- [x] **Cross-Platform Resolution**: Unit-tested `.venv\\Scripts\\python.exe` + `PATH` `mihomo.exe` on Windows alongside POSIX `.venv/bin/python`.',
          '- [x] **0-Account Sandbox Persistence**: Empty SQLite database completes `planning -> executing -> reviewing -> synthesizing -> completed` with 5 rich tasks, 97/100 starred winner, and exportable Markdown report.',
          '- [x] **1-Account Multi-Role Captain**: Solo account executes `[Architect]`, `[Builder]`, and `[Reviewer]` sequentially and synthesizes ranked Captain report.',
          '- [x] **Security Regression Suite**: Loopback Host/Origin `403`, path traversal `400`, fail-closed proxy deletion, and encrypted Vault checks 100% green.',
        ].join('\n'),
      },
    ],
  };
}

function emitBatchUpdated(events, batch) {
  if (!events || !batch) return;
  events.emit('batch.updated', { batch });
  events.emit('batch_updated', { batch });
}

function emitTaskUpdated(events, batchId, task) {
  if (!events || !task) return;
  events.emit('task.updated', { batch_id: batchId, task });
  events.emit('task_updated', { batch_id: batchId, task });
}

function emitTaskProgress(events, payload) {
  if (!events || !payload) return;
  events.emit('task.progress', payload);
  events.emit('task_progress', payload);
}

/**
 * Start a 0-account 5-agent live sandbox Captain demo batch.
 * Immediately creates persisted batch + 5 tasks in SQLite and returns `{ ok: true, batch_id, demo: true, batch }`,
 * while streaming real SSE transitions across ~5 seconds in the background.
 */
export function startSandboxDemo({
  store,
  events,
  dispatcher = null,
  prompt = '',
  preset = '',
  lang = 'en',
  durationMs = 4800,
} = {}) {
  const totalMs = Math.max(150, Math.min(15_000, Number(durationMs) || 4800));
  const scale = totalMs / 4800;
  const spec = buildScenarioContent({ lang, preset, prompt });

  const plan = spec.agents.map((ag) => ({
    account_id: null,
    member: ag.member,
    role: ag.role,
    prompt: ag.prompt,
  }));

  const initialCaptainState = {
    phase: 'planning',
    demo: true,
    lang: spec.lang,
    captain_id: null,
    captain_name: spec.captainName,
    captain_session_id: 'demo_captain_session',
    goal: spec.goal,
    confirm_plan: false,
    review_rounds_max: 1,
    review_round: 0,
    strategy: '',
    naming_rule: '',
    plan: [],
    review_log: [],
    report_markdown: '',
    verdict: '',
    rankings: [],
    status_message: spec.statusPlanning,
    error: null,
    updated_at: nowIso(),
  };

  const batch = store.createBatch({
    title: spec.title,
    mode: 'captain',
    promptTemplate: spec.goal,
    items: DEMO_AGENTS,
    targetAccountIds: [],
    useIsolatedThread: true,
    downloadMedia: false,
    waitSeconds: 60,
    captainAccountId: null,
    captainState: initialCaptainState,
  });

  const createdTasks = spec.agents.map((ag, idx) =>
    store.createTask({
      batchId: batch.id,
      accountId: null,
      accountName: ag.member,
      itemIndex: idx,
      itemText: ag.role,
      prompt: ag.prompt,
    })
  );

  const initialBatch = store.syncBatchCounters(batch.id);
  events?.emit('batch.created', { batch: initialBatch });
  emitBatchUpdated(events, initialBatch);

  let aborted = false;
  const isStopped = () => {
    if (aborted) return true;
    if (dispatcher?.cancelledBatches?.has(batch.id)) return true;
    try {
      // Check if store.db is still open and batch still exists
      const b = store.getBatch(batch.id);
      return !b || b.status === 'cancelled';
    } catch {
      return true;
    }
  };

  const sleep = (ms) =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(10, Math.round(ms * scale)));
      t.unref?.();
    });

  const patchCaptain = (patch) => {
    if (isStopped()) return null;
    const cur = store.getBatch(batch.id);
    if (!cur) return null;
    const nextState = { ...(cur.captain_state || {}), ...patch, updated_at: nowIso() };
    store.updateBatch(batch.id, { captain_state: nextState });
    const synced = store.syncBatchCounters(batch.id);
    emitBatchUpdated(events, synced);
    return synced;
  };

  const runPromise = (async () => {
    try {
      // Phase 1: Planning (~750ms)
      await sleep(750);
      if (isStopped()) return;

      const startedIso = nowIso();
      for (let i = 0; i < createdTasks.length; i += 1) {
        const t = createdTasks[i];
        const ag = spec.agents[i];
        const updatedTask = store.updateTask(t.id, {
          status: 'running',
          session_id: `demo_sess_${ag.member.toLowerCase()}`,
          started_at: startedIso,
        });
        emitTaskUpdated(events, batch.id, updatedTask);
        emitTaskProgress(events, {
          batch_id: batch.id,
          task_id: t.id,
          account_id: null,
          stage: 'running',
          message: ag.progress[0],
        });
      }

      patchCaptain({
        phase: 'executing',
        strategy: spec.strategy,
        naming_rule: spec.namingRule,
        plan,
        status_message: spec.statusExecuting,
      });

      // Phase 2: Staggered 5-agent execution & deliverables (~2400ms total)
      for (let i = 0; i < createdTasks.length; i += 1) {
        await sleep(220);
        if (isStopped()) return;
        const t = createdTasks[i];
        const ag = spec.agents[i];
        if (ag.progress[1]) {
          emitTaskProgress(events, {
            batch_id: batch.id,
            task_id: t.id,
            account_id: null,
            stage: 'streaming',
            message: ag.progress[1],
          });
        }
        await sleep(250);
        if (isStopped()) return;

        const finishedIso = nowIso();
        const simulatedDurationMs = 1400 + i * 420;
        const completedTask = store.updateTask(t.id, {
          status: 'completed',
          reply_text: ag.reply,
          commentary: ag.commentary,
          turns: [
            { role: 'user', text: ag.prompt, at: startedIso },
            { role: 'assistant', text: ag.reply, commentary: ag.commentary, seq: 2, at: finishedIso },
          ],
          last_seq: 2,
          finished_at: finishedIso,
          duration_ms: simulatedDurationMs,
        });
        const syncedMid = store.syncBatchCounters(batch.id);
        emitTaskUpdated(events, batch.id, completedTask);
        emitBatchUpdated(events, syncedMid);
      }

      // Phase 3: Auto-Review (~750ms)
      patchCaptain({
        phase: 'reviewing',
        review_round: 1,
        review_log: [
          {
            round: 1,
            note: spec.reviewNote,
            actions: [],
            at: nowIso(),
          },
        ],
        status_message: spec.statusReviewing,
      });
      await sleep(750);
      if (isStopped()) return;

      // Phase 4: Synthesizing -> Completed (~750ms)
      patchCaptain({
        phase: 'synthesizing',
        status_message: spec.statusSynthesizing,
      });
      await sleep(750);
      if (isStopped()) return;

      // Star the #1 adopted winner (Nova-Arch, 97/100)
      const rankings = spec.agents.map((ag, idx) => {
        const task = createdTasks[idx];
        if (ag.adopt) {
          const starredTask = store.updateTask(task.id, { starred: true });
          emitTaskUpdated(events, batch.id, starredTask);
        }
        return {
          task_id: task.id,
          member: ag.member,
          score: ag.score,
          note: ag.note,
          adopt: Boolean(ag.adopt),
        };
      });

      patchCaptain({
        phase: 'completed',
        verdict: spec.verdict,
        report_markdown: spec.reportMarkdown,
        rankings,
        status_message: spec.statusCompleted,
        error: null,
      });
    } catch {
      aborted = true;
    }
  })();

  if (dispatcher?.activeBatchPromises) {
    dispatcher.activeBatchPromises.set(batch.id, runPromise);
    runPromise.finally(() => {
      dispatcher.activeBatchPromises.delete(batch.id);
      dispatcher.cancelledBatches?.delete(batch.id);
    });
  }

  return {
    ok: true,
    batch_id: initialBatch.id,
    demo: true,
    batch: initialBatch,
  };
}
