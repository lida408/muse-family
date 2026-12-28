/**
 * MuseFamily (缪缪世家) · Bilingual Auto-Detect i18n Engine (EN / 中文)
 * Default language priority:
 *   1. URL ?lang=en|zh (if explicitly passed)
 *   2. localStorage.getItem('musehub_lang')
 *   3. (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
 */

export const STORAGE_LANG_KEY = 'musehub_lang';

export function detectInitialLang() {
  try {
    const urlLang = new URLSearchParams(window.location.search).get('lang');
    if (urlLang === 'en' || urlLang === 'zh') {
      return urlLang;
    }
  } catch {}
  try {
    const saved = localStorage.getItem(STORAGE_LANG_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {}
  const nav = (typeof navigator !== 'undefined' && (navigator.language || navigator.userLanguage)) || '';
  return String(nav).toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let currentLang = detectInitialLang();

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  const next = lang === 'zh' ? 'zh' : 'en';
  currentLang = next;
  try {
    localStorage.setItem(STORAGE_LANG_KEY, next);
  } catch {}
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  return next;
}

export const DEMO_SCENARIOS = [
  {
    id: 'saas_audit',
    icon: 'shieldCheck',
    label: {
      en: 'SaaS Architecture & Security Audit',
      zh: 'SaaS 架构设计与安全审计',
    },
    prompt: {
      en: 'Design, audit, and benchmark a local-first AI Code Review SaaS across 5 specialist agents: system architecture blueprint, core API implementation, threat-model security audit, developer growth loop, and release QA checklist.',
      zh: '由 5 位专职智能体协同设计并审计一套本地优先的 AI 代码审查 SaaS：涵盖系统架构蓝图、核心接口实现、安全威胁审计、开发者增长闭环与发版质检清单。',
    },
  },
  {
    id: 'competitor_growth',
    icon: 'radar',
    label: {
      en: 'Competitor Deep-Dive & Growth Plan',
      zh: '竞品深度拆解与增长方案',
    },
    prompt: {
      en: 'Run a 5-agent competitive teardown and 90-day developer growth plan for an open-source multi-agent MCP studio: positioning matrix, first-run onboarding funnel, technical showcase demos, community distribution, and conversion KPIs.',
      zh: '针对开源多智能体 MCP 协作工坊执行 5 智能体并行竞品深潜与 90 天增长规划：定位矩阵、首屏激活漏斗、技术实机演示、开发者社区分发与核心转化指标。',
    },
  },
  {
    id: 'creative_storyboard',
    icon: 'film',
    label: {
      en: '5-Angle Creative Storyboard & Copy',
      zh: '5 视角创意分镜与宣发母稿',
    },
    prompt: {
      en: 'Produce a 5-angle product launch creative pack in parallel: 30s cinematic video storyboard, 3-second scroll-stopping hooks, technical launch thread, interactive landing page hero copy, and visual QA rubric.',
      zh: '5 智能体并行产出一套产品发布创意方案包：30 秒电影级产品短片分镜、前 3 秒开场钩子对比、技术深度长帖、落地页首屏文案与视觉验收清单。',
    },
  },
];

export const STRINGS = {
  en: {
    // Brand & Meta
    'doc.title': 'MuseFamily · Multi-Agent Studio',
    'brand.name': 'MuseFamily',
    'brand.subtitle': 'Multi-Agent Studio',
    'brand.hero': 'MuseFamily · Multi-Agent Studio',

    // Sidebar
    'nav.newDispatch': 'New Dispatch',
    'nav.workbench': 'Workbench',
    'nav.squad': 'Agent Squad',
    'nav.review': 'Human Review',
    'nav.settings': 'Network & Settings',
    'side.directChat': 'Direct Chat',
    'side.recentBatches': 'Recent Dispatches',
    'side.noAgents': 'No active agents yet',
    'side.noBatches': 'No dispatches yet',
    'sse.connecting': 'Connecting',
    'sse.online': 'Live',
    'sse.reconnecting': 'Reconnecting',
    'theme.dark': 'Dark',
    'theme.light': 'Light',
    'theme.toggleTitle': 'Toggle warm parchment / dark theme',
    'lang.toggleTitle': 'Switch UI language (English / 中文)',

    // Home Hero & Sandbox Demo Card
    'home.syncing': 'Syncing agent squad and live quota gauges…',
    'demo.badge': 'INSTANT SANDBOX · ZERO CONFIG',
    'demo.title': 'Experience 5-Agent Captain Mode Live — No Account Needed',
    'demo.desc': 'Watch a Captain decompose a complex mission across 5 specialist agents (Nova-Arch · Build · Audit · Growth · QA), stream parallel deliverables, score 0–100, and synthesize an executive report.',
    'demo.cta': '⚡ Run 5-Agent Captain Demo (No Account Needed)',
    'demo.ctaRunning': 'Launching 5-Agent Sandbox…',
    'demo.composerBtn': '⚡ Live 5-Agent Sandbox Demo',
    'demo.composerBtnTitle': 'Run an instant 5-agent Captain Mode live demo (works with 0 accounts)',
    'demo.scenariosLabel': '1-Click Scenarios:',
    'demo.detectBtn': '🔍 Auto-Detect Local Browser Session',
    'demo.detecting': 'Scanning local browsers…',
    'demo.addAgentBtn': '+ Add Agent',

    // Composer
    'composer.placeholder': 'Assign a mission to MuseFamily, or drag & drop Docs / PDFs / Spreadsheets / Images here… (⌘ + Enter to dispatch)',
    'captain.label': 'Captain',
    'captain.autoReview': 'Auto-Review',
    'captain.round1': 'Max 1 round (Recommended)',
    'captain.round2': 'Max 2 rounds',
    'captain.round0': '0 rounds (Plan + Synthesize)',
    'captain.confirmLabel': 'Preview plan before dispatch',
    'captain.confirmTitle': 'Review the Captain’s role assignment and naming rules before launching agents',
    'captain.hint': 'Captain plans roles & naming autonomously → dispatches across isolated squad agents → reviews & course-corrects → scores 0–100 and synthesizes an executive report.',
    'captain.singleHint': 'Single-account Multi-Role Squad active (Architect · Builder · Reviewer)',
    'shard.head': 'Shard Task List (one item per line, reference via <code>{{item}}</code> in prompt)',
    'shard.placeholder': 'Topic 1: Local-first SQLite sync architecture\nTopic 2: Zero-trust MCP stdio security boundary\nTopic 3: Parallel agent evaluation rubric',
    'opts.batchTitle': 'Batch title (optional, auto-named if blank)',
    'opts.isolated': 'Isolated thread (keep main chat clean)',
    'opts.autoMedia': 'Auto-save generated images & videos',
    'opts.stagger': 'Staggered Dispatch',
    'opts.staggerTitle': 'Smoothly stagger parallel agent launches by a few seconds to prevent burst gateway spikes',
    'opts.sec': 's',
    'opts.maxConc': 'Max Concurrency',
    'opts.maxConcTitle': 'Maximum agents running simultaneously (0 = unlimited)',
    'opts.timeout': 'Timeout',
    'opts.dryRun': 'Dry-Run Plan',
    'composer.selectAgents': 'Select Agents',
    'composer.popTitle': 'Select Squad Agents',
    'composer.mediaMode': 'Video / Image',
    'composer.mediaModeTitle': 'Extend timeout and wait for rendered video/image artifacts to save locally',
    'composer.attach': 'Attach',
    'composer.attachTitle': 'Attach Word / Excel / PDF / PPT / TXT / Images / Videos, or drag & drop onto composer',
    'composer.antiQ': 'Direct Output',
    'composer.antiQTitle': 'Append a direct-execution constraint so agents deliver complete artifacts without asking clarifying questions',
    'mode.broadcast': 'Parallel',
    'mode.broadcastTitle': 'Send the same prompt concurrently to all selected agents',
    'mode.shard': 'Shard',
    'mode.shardTitle': 'Distribute multi-line items across available agents in parallel',
    'mode.leastBusy': 'Best Quota',
    'mode.leastBusyTitle': 'Automatically pick the idle agent with the highest remaining quota',
    'mode.captain': 'Captain Mode',
    'mode.captainTitle': 'Elect a Captain to plan specialist roles, coordinate naming, review outputs, score 0–100, and synthesize a report',
    'composer.optsTitle': 'Advanced dispatch options (isolated thread / concurrency / staggered dispatch / dry-run)',
    'composer.sendTitle': 'Dispatch mission (⌘+Enter)',
    'starters.saveCurrent': 'Save as Template',

    // Batch View & Focus Queue
    'batch.dockHint': 'Select cards above to send a unified follow-up while preserving each agent’s context',
    'batch.pickWaiting': 'Select Awaiting Input',
    'batch.pickDone': 'Select All Follow-up Ready',
    'batch.clear': 'Clear',
    'batch.replyPlaceholder': 'Send a unified follow-up, approval, or course-correction to selected agents… (⌘ + Enter)',
    'batch.attachNew': 'Attach File',
    'batch.waitMedia': 'Wait for Media',
    'batch.waitMediaTitle': 'Extend wait until generated video/image files finish downloading',
    'batch.sendReply': 'Send Follow-up',

    // Direct Chat View
    'chat.selectAgent': 'Select Agent',
    'chat.mainThread': 'Main Thread',
    'chat.newThread': '+ New Thread',
    'chat.syncHistory': 'Sync History',
    'chat.vmStatus': 'VM Status',
    'chat.openChrome': 'Isolated Chrome',
    'chat.emptyPick': 'Select an agent from “Direct Chat” in the left sidebar to start a 1-on-1 conversation.',
    'chat.emptyStart': 'Send a message below to begin, or click “Sync History” to pull cloud messages.',
    'chat.inputPlaceholder': 'Message this agent, or drag & drop docs / images / videos… (⌘ + Enter to send)',
    'chat.attachBtn': 'Attach Files',

    // Agent Squad View (Members)
    'members.title': 'Agent Squad',
    'members.subtitle': 'Live weekly quota gauges, token capacity, and isolated proxy routing · Standby pool preserves 100% of historical runs & artifacts',
    'members.detectLocal': '🔍 Auto-Detect Local Browser Session',
    'members.addAgent': '+ Add Agent',
    'members.batchImport': 'Batch Import (.txt)',
    'members.refreshQuotas': 'Refresh Quotas',
    'members.healthCheck': 'Health Check',
    'members.kpiTotal': 'Active Squad / Standby',
    'members.kpiReady': 'Online & Ready',
    'members.kpiQuota': 'Available Capacity',
    'members.kpiProxies': 'Isolated Endpoints',
    'members.tabActive': 'Active Squad',
    'members.tabFlagged': 'Session Recovery',
    'members.tabReserve': 'Standby Pool',
    'members.tabAll': 'All',
    'members.searchPlaceholder': 'Search alias, group, region, or role tag…',
    'members.allGroups': 'All Groups',
    'members.autoAssignProxies': 'Assign Proxies by Region',

    // Human Review View (Approvals)
    'approvals.title': 'Human Review',
    'approvals.subtitle': 'Approve VM actions in one click; Secure Input Cards transmit end-to-end encrypted via Noise directly to the agent’s cloud vault.',
    'approvals.managePrefills': 'Prefill Vault',
    'approvals.rescan': 'Rescan Now',
    'approvals.allowAll': 'Approve All',
    'approvals.emptyInit': 'Click “Rescan Now” in the top-right corner to check pending VM approvals and Secure Input Cards across your squad.',

    // Network & Settings View
    'settings.title': 'Network & Settings',
    'settings.subtitle': 'Isolated proxy routing pool, local multi-port router, encrypted prefill vault, and stdio MCP integration',
    'settings.tabNetwork': 'Isolated Proxy Routing',
    'settings.tabPrefills': 'Vault & Templates',
    'settings.tabMcp': 'Security & MCP',

    'clash.title': 'Local Multi-Port Proxy Router',
    'clash.detecting': 'Checking local Mihomo / Clash router binary…',
    'clash.rescan': 'Rescan',
    'clash.start': 'Start Multi-Port',
    'clash.reapply': 'Re-apply',
    'clash.stop': 'Stop Router',
    'clash.profileLabel': 'Select Profile (read-only import, leaves primary client untouched)',
    'clash.scanning': 'Scanning…',
    'clash.basePort': 'Start Port',
    'clash.maxNodes': 'Port Count (0 = All)',
    'clash.syncPool': 'Sync mapped ports into Isolated Proxy Pool below',
    'clash.autoAssign': 'Auto-assign across squad agents by region',
    'clash.boundary': 'Security boundary: listens strictly on <code>127.0.0.1</code> with TUN/LAN disabled; <strong>dedicated to isolated MuseFamily agent sessions only</strong>.',

    'proxy.addTitle': 'Add Isolated Proxies Manually',
    'proxy.addHint': 'Supports <code>http://</code>, <code>https://</code>, and <code>socks5://</code> (auto-upgraded to <code>socks5h://</code> for remote DNS resolution). One per line: <code>Label | Proxy URL</code>.',
    'proxy.placeholder': 'us-west-01 | socks5://user:pass@host:port',
    'proxy.testFirst': 'Test First Line',
    'proxy.importBtn': 'Add to Proxy Pool',
    'proxy.poolTitle': 'Isolated Proxy Pool',
    'proxy.testAll': 'Benchmark All',
    'proxy.assignByRegion': 'Assign by Region',

    'prefill.title': 'Encrypted Local Login Prefill Vault',
    'prefill.hint': 'Encrypted locally via <code>AES-256-GCM + OS Keychain</code>. Automatically suggests matching credentials by domain when a Secure Input Card appears.',
    'prefill.label': 'Profile Name',
    'prefill.labelPlaceholder': 'e.g. Staging Portal',
    'prefill.domain': 'Matching Domain',
    'prefill.domainPlaceholder': 'e.g. github.com',
    'prefill.user': 'Username / Email',
    'prefill.userPlaceholder': 'Login email or handle',
    'prefill.pass': 'Password (Encrypted)',
    'prefill.passPlaceholder': 'Encrypted at rest, never echoed',
    'prefill.saveBtn': '+ Save to Encrypted Vault',

    'preset.title': 'Mission Templates & Quick Follow-ups',
    'preset.hint': 'Includes curated multi-agent workflows (Video Director, Skill Installer, Daily Sentinel, Spaces Builder, and 1-click triage replies). Add your own anytime.',
    'preset.kind': 'Placement',
    'preset.kindDispatch': 'Workbench Starter Template',
    'preset.kindFollowup': 'Batch Quick Follow-up Chip',
    'preset.shortTitle': 'Short Title',
    'preset.shortTitlePlaceholder': 'e.g. Security Audit Rubric',
    'preset.bodyLabel': 'Template Body (use <code>{{item}}</code> in Shard mode)',
    'preset.bodyPlaceholder': 'Enter reusable prompt template or quick follow-up reply…',
    'preset.saveBtn': '+ Save Template',

    'sec.auditTitle': 'Local Privacy & Security Architecture',
    'sec.loading': 'Loading…',
    'sec.tokenTitle': 'Local Loopback API Token (Masked)',
    'sec.tokenHint': 'Restricted strictly to local <code>127.0.0.1</code> CLI scripts, Session Bridge extension, and stdio MCP.',
    'sec.show': 'Show',
    'sec.hide': 'Hide',
    'sec.copy': 'Copy',
    'sec.rotate': 'Rotate',
    'sec.curlLabel': 'REST Parallel Dispatch Example',
    'sec.mcpTitle': 'MCP Server Configuration (Claude Code / Codex / Cursor / Antigravity)',
    'sec.mcpHint': 'Paste into your AI IDE’s MCP settings to orchestrate MuseFamily Captain Mode and squad tools directly from any repository.',
    'sec.copyMcp': 'Copy MCP Config',
    'sec.extTitle': 'MuseFamily Session Bridge (Chrome Extension · 40-Line Auditable Source)',
    'sec.extHint': 'Open <code>chrome://extensions</code> → enable “Developer mode” → click “Load unpacked” → select the <code>chrome-extension</code> folder in this project to sync a logged-in Muse session in one click (or use “Auto-Detect Local Browser Session” directly).',

    // Modals
    'modal.accAddTitle': 'Add Squad Agent',
    'modal.accName': 'Agent Alias / Number',
    'modal.accNamePlaceholder': 'e.g. Agent-01 / Architect',
    'modal.accGroup': 'Squad Group',
    'modal.accGroupPlaceholder': 'e.g. Primary / Agent Squad',
    'modal.accGroupDefault': 'Agent Squad',
    'modal.accRole': 'Squad Assignment',
    'modal.accRoleActive': 'Active Squad (eligible for daily dispatch & orchestration)',
    'modal.accRoleReserve': 'Standby Pool (idle backup, zero port usage, instant hot-swap)',
    'modal.accTag': 'Role / Plan Tag (optional, e.g. "Pro", "Security")',
    'modal.accTagPlaceholder': 'Leave blank to display live weekly quota percentage',
    'modal.accProxy': 'Isolated Egress Route',
    'modal.accProxyDirect': 'Direct Connection (matches system browser, ideal for single/primary account)',
    'modal.accProxyPool': 'From Isolated Proxy Pool (recommended for multi-agent isolation)',
    'modal.accProxyCustom': 'Custom Proxy URL',
    'modal.accCookie': 'Muse Session Cookie (optional — or sign in via Isolated Chrome after saving)',
    'modal.accCookiePlaceholder': 'Paste hatch_sess value / Cookie header / JSON / cookies.txt',
    'modal.accNotes': 'Notes',
    'modal.accNotesPlaceholder': 'Specialty role, persona notes, or account handle…',
    'modal.cancel': 'Cancel',
    'modal.close': 'Close',
    'modal.saveAgent': 'Save Agent',

    'modal.batchTitle': 'Batch Import Squad Agents',
    'modal.batchHint': 'Supports structured <code>.txt</code> manifests and <code>.json</code> exports with automatic sequential numbering. Importing into “Standby Pool” keeps active routing untouched; enable “Refresh existing sessions” to update cookies in bulk.',
    'modal.batchRoleLabel': 'Target Pool',
    'modal.batchRoleReserve': 'Standby Pool (ready for 1-click promotion or hot-swap)',
    'modal.batchRoleActive': 'Active Squad (immediately eligible for dispatch)',
    'modal.batchGroupLabel': 'Default Group',
    'modal.batchAutoProxy': 'Interleave isolated proxies by region when importing to Active Squad',
    'modal.batchUpdateDup': 'Refresh session credentials when matching email or cookie exists',
    'modal.batchPickFile': 'Load .txt / .json File',
    'modal.batchPickHint': 'Or paste manifest text directly below',
    'modal.batchTextPlaceholder': 'Choose a file above, or paste your agent manifest here…',
    'modal.batchStart': 'Import Agents',

    'modal.secTitle': 'Secure Input Card',
    'modal.secSubtitle': 'Encrypted Authentication',
    'modal.secOtpLabel': 'Verification Code',
    'modal.secOtpPlaceholder': 'Enter verification code…',
    'modal.secUserLabel': 'Username / Email',
    'modal.secUserPlaceholder': 'Enter username or email…',
    'modal.secPassLabel': 'Password',
    'modal.secPassPlaceholder': 'Enter password…',
    'modal.secPersist': 'Save to this agent’s cloud vault (auto-reuse on same domain)',
    'modal.secSavePrefill': 'Also save to local encrypted Prefill Vault (1-click fill for any agent)',
    'modal.secHint': 'Transmitted end-to-end encrypted via Noise protocol directly to the agent’s VM vault (<code>authd</code>) — never logged or exposed in chat text.',
    'modal.secFallbackChrome': 'Open Isolated Chrome Instead',
    'modal.secSubmit': 'Submit Encrypted & Continue',

    'modal.fqTitle': 'Focus Queue',
    'modal.fqPrev': 'Prev',
    'modal.fqNext': 'Next',

    'modal.rvTitle': 'Session Recovery Assistant',
    'modal.rvNext': 'Next Session',
  },

  zh: {
    // Brand & Meta
    'doc.title': '缪缪世家 · 多智能体工坊',
    'brand.name': '缪缪世家',
    'brand.subtitle': '多智能体工坊',
    'brand.hero': '缪缪世家 · 多智能体工坊',

    // Sidebar
    'nav.newDispatch': '新建派单',
    'nav.workbench': '工作台',
    'nav.squad': '智能体编队',
    'nav.review': '人工审阅',
    'nav.settings': '网络与设置',
    'side.directChat': '快捷单聊',
    'side.recentBatches': '最近任务记录',
    'side.noAgents': '暂无正式智能体',
    'side.noBatches': '还没有派单记录',
    'sse.connecting': '连接中',
    'sse.online': '实时在线',
    'sse.reconnecting': '重连中',
    'theme.dark': '深色',
    'theme.light': '暖纸',
    'theme.toggleTitle': '切换暖纸 / 暖炭主题',
    'lang.toggleTitle': '切换界面语言 (EN / 中文)',

    // Home Hero & Sandbox Demo Card
    'home.syncing': '正在同步智能体编队与实时配额…',
    'demo.badge': '零配置实机沙盒 · 免账号即刻体验',
    'demo.title': '10 秒实机体验 5 智能体队长协作 — 无需登录账号',
    'demo.desc': '一键观看队长将复杂任务拆解给 5 位专职智能体（架构 · 实现 · 审计 · 增长 · 质检），实时流式交付方案、0–100 自动评分并合成总报告。',
    'demo.cta': '⚡ 免账号一键体验 5 智能体队长实战',
    'demo.ctaRunning': '正在启动 5 智能体沙盒…',
    'demo.composerBtn': '⚡ 5 智能体沙盒实战演示',
    'demo.composerBtnTitle': '免账号一键运行 5 智能体队长模式实时演示',
    'demo.scenariosLabel': '一键场景试跑：',
    'demo.detectBtn': '🔍 自动检测本机浏览器会话',
    'demo.detecting': '正在扫描本机浏览器…',
    'demo.addAgentBtn': '+ 新增智能体',

    // Composer
    'composer.placeholder': '给缪缪世家下达任务目标，或直接把 Word / PDF / Excel / 图片拖到这里…（⌘ + Enter 发送）',
    'captain.label': '队长',
    'captain.autoReview': '自动巡检纠偏',
    'captain.round1': '最多 1 轮（推荐）',
    'captain.round2': '最多 2 轮',
    'captain.round0': '0 轮（拆解 + 汇总）',
    'captain.confirmLabel': '先看队长拆解再执行',
    'captain.confirmTitle': '勾选后先查看队长的角色分工与命名规范，确认后再并发执行',
    'captain.hint': '队长自主统筹命名与分工（免反问直出）→ 并发派发给各独立智能体 → 自动巡检纠偏 → 评分标星采纳并出具总报告。',
    'captain.singleHint': '单号多角色评审团模式已就绪（架构 · 实现 · 审校）',
    'shard.head': '分片任务清单（每行一条，模板中可用 <code>{{item}}</code> 引用）',
    'shard.placeholder': '模块 1：本地优先 SQLite 同步架构设计\n模块 2：MCP stdio 零信任安全边界审计\n模块 3：多智能体并发评测指标体系',
    'opts.batchTitle': '批次名称（可选，留空自动命名）',
    'opts.isolated': '独立旁聊（不干扰主对话）',
    'opts.autoMedia': '自动下载图片/视频成品',
    'opts.stagger': '错峰平滑调度',
    'opts.staggerTitle': '多智能体并行时自动平滑错开启动间隔，保障网关请求稳定顺畅',
    'opts.sec': '秒',
    'opts.maxConc': '并发上限',
    'opts.maxConcTitle': '限制同时运行的最大智能体数，平滑队列调度（填 0 表示不限制）',
    'opts.timeout': '超时',
    'opts.dryRun': '预演计划',
    'composer.selectAgents': '选择智能体',
    'composer.popTitle': '选择派单智能体',
    'composer.mediaMode': '视频 / 出图',
    'composer.mediaModeTitle': '开启后延长等待至视频/图片成品渲染落盘',
    'composer.attach': '附件',
    'composer.attachTitle': '支持上传 Word / Excel / PDF / PPT / TXT / 图片 / 视频等任意文件，也可直接拖入输入框',
    'composer.antiQ': '免反问',
    'composer.antiQTitle': '自动在指令末尾附加「免反问直出」约束，按最优专业默认方案直接交付成品',
    'mode.broadcast': '并发',
    'mode.broadcastTitle': '同一指令并发派发给全部选中智能体',
    'mode.shard': '分片',
    'mode.shardTitle': '多行清单自动分片给空闲智能体并行执行',
    'mode.leastBusy': '挑高额',
    'mode.leastBusyTitle': '自动挑选空闲且剩余配额最高的智能体',
    'mode.captain': '队长',
    'mode.captainTitle': '由一位队长全权统筹命名、拆解分工、巡检纠偏并出具总报告',
    'composer.optsTitle': '高级选项（独立旁聊 / 并发上限 / 错峰平滑调度 / 预演）',
    'composer.sendTitle': '派发任务 (⌘+Enter)',
    'starters.saveCurrent': '存当前为模板',

    // Batch View & Focus Queue
    'batch.dockHint': '勾选上方卡片即可向多位智能体统一回话（保留各自上下文）',
    'batch.pickWaiting': '勾选全部「待拍板」',
    'batch.pickDone': '全选可追问',
    'batch.clear': '清空',
    'batch.replyPlaceholder': '对已勾选的智能体统一回话、拍板或纠偏，也可直接拖入新文件…（⌘ + Enter 并发追问）',
    'batch.attachNew': '附新文件',
    'batch.waitMedia': '等出片',
    'batch.waitMediaTitle': '开启后延长等待至视频/图片成片落盘',
    'batch.sendReply': '统一追问',

    // Direct Chat View
    'chat.selectAgent': '选择智能体',
    'chat.mainThread': '主对话',
    'chat.newThread': '+ 新旁聊',
    'chat.syncHistory': '同步历史',
    'chat.vmStatus': '云电脑状态',
    'chat.openChrome': '独立 Chrome',
    'chat.emptyPick': '从左侧「快捷单聊」选择一位智能体即可开始对话。',
    'chat.emptyStart': '直接输入消息开始对话，或点右上角「同步历史」拉取远端记录。',
    'chat.inputPlaceholder': '对当前智能体说话，或直接拖入文档/图片/视频…（⌘ + Enter 发送）',
    'chat.attachBtn': '文件 / 附件',

    // Agent Squad View (Members)
    'members.title': '智能体编队',
    'members.subtitle': '实时展示周配额余量、Token 容量与独立网络隔离状态 · 切换预备编队 100% 保留历史工作与产出',
    'members.detectLocal': '🔍 自动检测本机浏览器会话',
    'members.addAgent': '+ 新增智能体',
    'members.batchImport': '批量导入 (.txt)',
    'members.refreshQuotas': '刷新全员配额',
    'members.healthCheck': '全员测活',
    'members.kpiTotal': '正式编队 / 预备编队',
    'members.kpiReady': '在线就绪',
    'members.kpiQuota': '可用配额容量',
    'members.kpiProxies': '独立路由端口',
    'members.tabActive': '正式编队',
    'members.tabFlagged': '会话健康与恢复',
    'members.tabReserve': '预备编队',
    'members.tabAll': '全部',
    'members.searchPlaceholder': '搜索编号、昵称、分组、地区或标签…',
    'members.allGroups': '全部分组',
    'members.autoAssignProxies': '按地区分配独立路由',

    // Human Review View (Approvals)
    'approvals.title': '人工审阅',
    'approvals.subtitle': '云端操作一键审批放行；安全输入卡在当前页面弹窗内经 Noise 加密通道直达云端保险库，无需新开窗口',
    'approvals.managePrefills': '管理预填本',
    'approvals.rescan': '立即重扫',
    'approvals.allowAll': '批准全部审批',
    'approvals.emptyInit': '点击右上角「立即重扫」，汇总全员待审批操作与安全输入卡。',

    // Network & Settings View
    'settings.title': '网络与设置',
    'settings.subtitle': '独立网络隔离路由池、本机多端口分流、加密安全预填本，以及安全 & MCP 接入',
    'settings.tabNetwork': '独立网络隔离',
    'settings.tabPrefills': '预填本 & 模板',
    'settings.tabMcp': '安全 & MCP',

    'clash.title': '本机多端口独立路由池（只读配置导入）',
    'clash.detecting': '正在检测本机多端口路由内核…',
    'clash.rescan': '重新扫描',
    'clash.start': '启动多端口',
    'clash.reapply': '重新应用',
    'clash.stop': '停止路由池',
    'clash.profileLabel': '选择路由配置文件（只读解析，不改动原客户端设置）',
    'clash.scanning': '正在扫描…',
    'clash.basePort': '起始端口',
    'clash.maxNodes': '映射数量（0 = 全部）',
    'clash.syncPool': '启动后同步至下方独立网络路由池',
    'clash.autoAssign': '同时按地区分配给编队成员',
    'clash.boundary': '安全边界：仅监听本机 <code>127.0.0.1</code>、关闭全局 TUN/LAN；<strong>专为多智能体独立会话隔离提供本地端口映射</strong>。',

    'proxy.addTitle': '手动添加独立路由端点',
    'proxy.addHint': '支持 <code>http://</code>、<code>https://</code>、<code>socks5://</code>（自动升级 <code>socks5h://</code> 保障远端 DNS 解析）。每行一条，支持 <code>名称 | 路由地址</code>。',
    'proxy.placeholder': 'us-west-01 | socks5://user:pass@host:port',
    'proxy.testFirst': '测试第一行',
    'proxy.importBtn': '加入路由池',
    'proxy.poolTitle': '独立网络路由池',
    'proxy.testAll': '批量测速',
    'proxy.assignByRegion': '按地区分配',

    'prefill.title': '本机加密安全登录预填本',
    'prefill.hint': '采用本机 <code>AES-256-GCM + 系统钥匙串</code> 加密存储；安全输入卡弹出时按站点域名自动推荐，一键预填、确认后提交。',
    'prefill.label': '档案名称',
    'prefill.labelPlaceholder': '如：测试环境门户',
    'prefill.domain': '匹配站点域名',
    'prefill.domainPlaceholder': '如：github.com',
    'prefill.user': '账号 / 邮箱',
    'prefill.userPlaceholder': '登录邮箱或用户名',
    'prefill.pass': '密码（加密存储）',
    'prefill.passPlaceholder': '加密保存，列表不回显',
    'prefill.saveBtn': '+ 存入本机加密预填本',

    'preset.title': '常用任务模板 & 快捷回话',
    'preset.hint': '已预置多智能体高阶协作模板（Muse Video 2 导演分镜、批量装载 Skill、定时巡检哨兵、Spaces 互动看板与快捷回话），也可随时新增自定义模板。',
    'preset.kind': '模板位置',
    'preset.kindDispatch': '工作台派单模板',
    'preset.kindFollowup': '批次底部快捷回话',
    'preset.shortTitle': '模板短标题',
    'preset.shortTitlePlaceholder': '如：架构安全审计清单',
    'preset.bodyLabel': '模板正文（分片模式可用 <code>{{item}}</code>）',
    'preset.bodyPlaceholder': '输入常用提示词或快捷回话内容…',
    'preset.saveBtn': '+ 保存模板',

    'sec.auditTitle': '本地隐私与安全架构核验',
    'sec.loading': '加载中…',
    'sec.tokenTitle': '本机 API Token（默认脱敏）',
    'sec.tokenHint': '仅限本机 <code>127.0.0.1</code> 脚本、会话桥接扩展或 stdio MCP 调用。',
    'sec.show': '显示',
    'sec.hide': '隐藏',
    'sec.copy': '复制',
    'sec.rotate': '轮换',
    'sec.curlLabel': 'REST 并发派单示例',
    'sec.mcpTitle': 'MCP Server 接入配置（Claude Code / Codex / Cursor / Antigravity）',
    'sec.mcpHint': '复制粘贴到 AI 客户端的 MCP 设置后，在任意代码库里都能直接调度「缪缪世家」队长模式与全部智能体。',
    'sec.copyMcp': '复制 MCP 配置',
    'sec.extTitle': 'MuseFamily Session Bridge（Chrome 会话桥接扩展 · 40 行可审计源码）',
    'sec.extHint': '打开 Chrome → <code>chrome://extensions</code> → 开启右上角「开发者模式」→ 点「加载已解压的扩展程序」→ 选中项目目录下的 <code>chrome-extension</code> 文件夹即可一键同步浏览器已登录的 Muse 会话（也可直接使用「自动检测本机浏览器会话」）。',

    // Modals
    'modal.accAddTitle': '新增智能体成员',
    'modal.accName': '智能体编号 / 昵称',
    'modal.accNamePlaceholder': '例如：01 / 架构师',
    'modal.accGroup': '所属编队分组',
    'modal.accGroupPlaceholder': '例如：主力组 / 智能体编队',
    'modal.accGroupDefault': '智能体编队',
    'modal.accRole': '编队角色状态',
    'modal.accRoleActive': '正式编队（参与日常派单与队长调度）',
    'modal.accRoleReserve': '预备编队（暂不参战，零端口占用，随时一键替补）',
    'modal.accTag': '角色 / 配额标签（可选，如「Pro」「安全审校」）',
    'modal.accTagPlaceholder': '留空则直接展示实时同步的周配额百分比',
    'modal.accProxy': '独立网络隔离出口',
    'modal.accProxyDirect': '本机直连（与系统主浏览器一致，适合单号或主力号）',
    'modal.accProxyPool': '从独立网络路由池选择（适合多智能体会话隔离）',
    'modal.accProxyCustom': '自定义路由地址',
    'modal.accCookie': 'Muse 会话凭证（可选：留空则保存后点「独立 Chrome」登录）',
    'modal.accCookiePlaceholder': '粘贴 hatch_sess 值 / Cookie 字符串 / JSON / cookies.txt',
    'modal.accNotes': '备注',
    'modal.accNotesPlaceholder': '记录专长角色、系统设定或账号标识…',
    'modal.cancel': '取消',
    'modal.close': '关闭',
    'modal.saveAgent': '保存智能体',

    'modal.batchTitle': '批量导入智能体编队',
    'modal.batchHint': '原生支持结构化 <code>.txt</code> 清单与 <code>.json</code> 配置，自动顺延数字编号。导入「预备编队」不占用活跃路由端口；勾选「自动刷新已有会话」可批量更新凭证。',
    'modal.batchRoleLabel': '目标编队',
    'modal.batchRoleReserve': '导入到预备编队（暂不参战，随时转正或替补）',
    'modal.batchRoleActive': '导入到正式编队（立即可参与派单）',
    'modal.batchGroupLabel': '默认分组',
    'modal.batchAutoProxy': '正式入编时按地区交错分配独立网络路由池',
    'modal.batchUpdateDup': '相同账号标识或凭证时自动刷新会话状态',
    'modal.batchPickFile': '选择 .txt / .json 文件载入',
    'modal.batchPickHint': '也可直接粘贴到下方文本框',
    'modal.batchTextPlaceholder': '选择文件载入，或在此粘贴编队清单…',
    'modal.batchStart': '开始导入',

    'modal.secTitle': '安全输入卡',
    'modal.secSubtitle': '端到端加密认证',
    'modal.secOtpLabel': '验证码',
    'modal.secOtpPlaceholder': '输入收到的验证码…',
    'modal.secUserLabel': '账号 / 邮箱',
    'modal.secUserPlaceholder': '输入账号或邮箱…',
    'modal.secPassLabel': '密码',
    'modal.secPassPlaceholder': '输入密码…',
    'modal.secPersist': '保存到该智能体的云端安全保险库（下次同站点自动复用）',
    'modal.secSavePrefill': '同时存入本机加密预填本（下次任意智能体同站点一键预填）',
    'modal.secHint': '提交内容经 Noise 端到端加密通道直达该智能体云主机保险库（<code>authd</code>），不记日志、不进入聊天正文；勾选存入预填本时以 AES-256-GCM 加密保存在本机。',
    'modal.secFallbackChrome': '改用独立 Chrome',
    'modal.secSubmit': '加密提交并继续',

    'modal.fqTitle': '专注队列',
    'modal.fqPrev': '上一位',
    'modal.fqNext': '下一位',

    'modal.rvTitle': '会话健康与恢复向导',
    'modal.rvNext': '下一位待恢复',
  },
};

export function t(key, vars = null) {
  const dict = STRINGS[currentLang] || STRINGS.en;
  let val = dict[key] ?? STRINGS.en[key] ?? key;
  if (vars && typeof val === 'string') {
    for (const [k, v] of Object.entries(vars)) {
      val = val.replaceAll(`{${k}}`, String(v ?? ''));
    }
  }
  return val;
}

export function tx(enText, zhText) {
  return currentLang === 'zh' ? zhText : enText;
}

/**
 * Localizes seeded DB presets (which db.mjs seeds in Chinese on first boot)
 * into idiomatic English when currentLang === 'en', while keeping custom user presets untouched.
 */
const SEEDED_PRESET_TRANSLATIONS = {
  'Muse Video 2 导演分镜模板': {
    enTitle: 'Muse Video 2 Director Storyboard',
    enBody:
      'Generate a 10-second cinematic short video using Muse Video 2 with synchronized ambient audio.\nRequirements: use positive visual descriptions throughout, wrap spoken dialogue in double quotes, and keep frames clean without text overlays.\nStoryboard theme: {{item}}',
    zhTitle: 'Muse Video 2 导演分镜模板',
  },
  '批量灌装 Skill / SOP': {
    enTitle: 'Install Skill / Engineering SOP',
    enBody:
      'Read the attached SKILL.md / SOP specification thoroughly, organize its workflow, output schema, and guardrails into your persistent workspace memory, and follow it strictly on future tasks. Reply with "Skill Installed" plus a 3-bullet executive summary.',
    zhTitle: '批量装载 Skill / SOP',
  },
  '多号并行赛马出方案': {
    enTitle: 'Parallel Multi-Angle Proposals',
    enBody:
      'Deliver one differentiated, high-conviction proposal for the following topic (include a sharp 3-second opening hook, core architecture/structure, and concrete execution steps in under 300 words):\n{{item}}',
    zhTitle: '多智能体并行方案比选',
  },
  '静默定时哨兵（每日巡检）': {
    enTitle: 'Daily Silent Sentinel Monitor',
    enBody:
      'Create a scheduled daily check at 09:00 AM to monitor "{{item}}" for major releases, breaking changes, or notable shifts. Only send a concise briefing when meaningful changes occur; stay silent otherwise. Confirm once the schedule is active.',
    zhTitle: '静默定时哨兵（每日巡检）',
  },
  'Spaces 互动工具赛马': {
    enTitle: 'Interactive Space App Builder',
    enBody:
      'Build a clean, modern interactive single-page utility / dashboard inside your Muse Space (with standalone HTML export) for: {{item}}. Deliver the working v1 and summarize its key capabilities.',
    zhTitle: 'Spaces 互动应用构建',
  },
  '按最优默认直接干，别再反问': {
    enTitle: 'Proceed with best defaults (no questions)',
    enBody: 'No further confirmation needed—proceed directly using your best engineering judgment and professional defaults, and deliver the final output.',
    zhTitle: '按最优默认直接执行',
  },
  '直接出最终视频 / 成品': {
    enTitle: 'Render final media / artifact now',
    enBody: 'Direction approved—invoke your generation tools now and deliver the final rendered image/video/file rather than a text outline.',
    zhTitle: '直接生成最终视频 / 成品',
  },
  '换个更有创意的角度重写': {
    enTitle: 'Reframe with a bolder angle',
    enBody: 'Keep the core objective, but reframe this with a sharper, more original engineering or creative angle and deliver a fresh version.',
    zhTitle: '换个更具差异化的角度重写',
  },
  '先停手，汇报当前进度': {
    enTitle: 'Pause & report current progress',
    enBody: 'Pause current execution without further external calls or edits, and summarize what is completed so far plus any generated files in 3 concise bullets.',
    zhTitle: '暂停并汇报当前进度',
  },
};

export function localizePreset(preset) {
  if (!preset) return preset;
  const rawTitle = String(preset.title || '').trim();
  // Strip any leading emoji before lookup just in case
  const cleanKey = rawTitle.replace(/^[\s\uFE0F\u200D\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2300-\u23FF\u2B50\u2B55]+/u, '').trim();
  const mapped = SEEDED_PRESET_TRANSLATIONS[cleanKey] || SEEDED_PRESET_TRANSLATIONS[rawTitle];
  if (!mapped) return preset;
  if (currentLang === 'en') {
    return { ...preset, title: mapped.enTitle, body: mapped.enBody };
  }
  return { ...preset, title: mapped.zhTitle || preset.title };
}

export function localizeGroupName(group = '') {
  const g = String(group || '').trim();
  if (!g) return '';
  if (currentLang === 'en') {
    if (g === '我的主力') return 'Primary';
    if (g === '批量军团' || g === '智能体编队') return 'Agent Squad';
    if (g === '预备役' || g === '预备编队') return 'Standby Pool';
    return g;
  }
  if (g === '批量军团') return '智能体编队';
  if (g === '预备役') return '预备编队';
  if (g === 'Primary' || g === 'Main') return '主力组';
  if (g === 'Agent Squad') return '智能体编队';
  if (g === 'Standby Pool') return '预备编队';
  return g;
}

export function isPrimaryGroup(group = '') {
  const g = String(group || '').trim();
  return g === '我的主力' || g === '主力组' || g === 'Primary' || g === 'Main';
}

export function localizeProxyPresetLabel(label = '') {
  const s = String(label || '');
  if (currentLang === 'en') {
    return s
      .replace('本机 Clash 混合口', 'Local Router Mixed')
      .replace('本机 Clash Verge', 'Local Router Port')
      .replace('本机 v2rayN', 'Local SOCKS5')
      .replace('本机 Sing-box', 'Local Proxy');
  }
  return s
    .replace('Clash 混合口', '混合端口')
    .replace('Clash Verge', '本地端口')
    .replace('v2rayN', 'SOCKS5 端口');
}

export function applyStaticI18n(root = document) {
  document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';

  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    const val = t(key);
    if (val !== key) el.textContent = val;
  });

  root.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.dataset.i18nHtml;
    const val = t(key);
    if (val !== key) el.innerHTML = val;
  });

  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    const val = t(key);
    if (val !== key) el.setAttribute('placeholder', val);
  });

  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle;
    const val = t(key);
    if (val !== key) el.setAttribute('title', val);
  });

  const langBtn = document.getElementById('btn-lang-toggle');
  if (langBtn) {
    langBtn.innerHTML =
      currentLang === 'en'
        ? `<strong class="lang-act">EN</strong><span class="lang-sep">/</span><span>中文</span>`
        : `<span>EN</span><span class="lang-sep">/</span><strong class="lang-act">中文</strong>`;
    langBtn.setAttribute('title', t('lang.toggleTitle'));
  }
}
