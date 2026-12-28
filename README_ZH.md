<div align="center">

<img src="docs/assets/logo.svg" alt="缪缪世家 · MuseFamily / MuseFleet MCP Logo" width="92" height="92" />

<h1>缪缪世家 · MuseFamily / MuseFleet MCP</h1>

<p><strong>零第三方 npm 依赖的本地 Meta Muse (<code>muse.ai</code>) 多智能体协同工坊与原生 Stdio MCP Server</strong></p>
<p><em>一行 <code>npx</code> 即开即用 · 免账号 10 秒体验 5 智能体队长实战 · 单号多角色评审团 · 多智能体进程隔离 · 原生接入 Claude Code / Codex / Cursor</em></p>

<p>
  <a href="https://github.com/lida408/muse-family/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lida408/muse-family/ci.yml?branch=main&style=flat-square&label=CI&color=2B6B4F" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2B6B4F?style=flat-square" alt="MIT 开源协议" /></a>
  <img src="https://img.shields.io/badge/version-v1.1.0-C96442?style=flat-square" alt="v1.1.0" />
  <img src="https://img.shields.io/badge/npm_%E4%BE%9D%E8%B5%96-0-1E1D1B?style=flat-square" alt="0 npm 依赖" />
  <img src="https://img.shields.io/badge/MCP-Ready_(10_Tools)-C96442?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/npx-%E4%B8%80%E9%94%AE%E5%90%AF%E5%8A%A8-2B6B4F?style=flat-square" alt="npx 一键启动" />
  <a href="https://github.com/lida408/muse-family/stargazers"><img src="https://img.shields.io/github/stars/lida408/muse-family?style=flat-square&color=C96442" alt="GitHub Stars" /></a>
</p>

<p>
  <a href="README.md">English</a> · <strong>简体中文</strong> · <a href="https://lida408.github.io/muse-family/zh/">中文官网与在线演示</a> · <a href="https://lida408.github.io/muse-family/llms.txt">llms.txt</a>
</p>

</div>

```bash
npx -y github:lida408/muse-family
```

<div align="center">
  <sub>免手动克隆 · 零第三方 <code>npm</code> 包 · 自动初始化隔离 Python <code>.venv</code> · 浏览器打开 <code>http://127.0.0.1:4321</code> 即可免账号实测 5 智能体队长流水线</sub>
</div>

<br />

<p align="center">
  <img src="docs/assets/hero-demo-zh.gif" alt="缪缪世家 5 智能体队长模式实机演示" width="100%" />
</p>

---

## 覆盖 99% 开发者的三档工作流（0 号 / 1 号 / 团队编队）

不论你只是想花 10 秒看懂多智能体协同效果、手里只有 **1 个日常自用 `muse.ai` 账号**，还是团队内部需要并行调度多角色研究与创作小队，**缪缪世家（`MuseFamily / MuseFleet MCP`）** 都能在 **100% 本机 `127.0.0.1`** 上即刻跑通：

| 使用场景 | 开箱即用体验 |
| :--- | :--- |
| **0 账号（零门槛实机体验）** | 打开 `http://127.0.0.1:4321`，点击 **`⚡ 免账号一键体验 5 智能体队长实战`**（`Live 5-Agent Sandbox Demo`），10 秒内完整观看队长拆解任务、5 名专职智能体（架构 / 实现 / 安全审校 / 增长 / 质检）并行流式交付、`0–100` 自动评分标星与高管级汇总报告。 |
| **1 个账号（个人主力开发者）** | 点击 **`🔍 自动识别本机浏览器会话`**，一键接入本机 Chrome / Arc / Brave / Edge 已登录的 `muse.ai` 会话；直接开启 **单号多角色评审团（`架构师 · 实现者 · 审校官`）** 三视角协同推理，或通过原生 `stdio` MCP（`musefleet-mcp`）接入 **Claude Code、Codex、Cursor**。 |
| **2–20+ 账号（团队多智能体编队）** | 每个智能体运行在独立的操作系统级 Python Sidecar 子进程中，配备 **AES-256-GCM + 系统钥匙串**本地加密保险库、Superhuman 式**第二轮专注收口队列（Focus Queue）**、备用编队无缝热切换（历史交付物 100% 留存本地 SQLite）以及 Fail-Closed `socks5h://` 独立会话路由。 |

---

## 核心工程特性

- **零云端托管 · 零第三方 npm 依赖**：服务端纯基于 Node.js 22+ 原生内置模块（`node:sqlite`、`node:http`、`node:crypto`、`node:child_process`）编写，**0 个第三方 `npm` 依赖包**，仅监听本机回环地址 `127.0.0.1`，零遥测上报，源码可逐行审计。
- **中英双语（`中文 / EN`）自适应工作台**：根据浏览器语言自动切换中英文专业界面，侧栏底部支持一键无缝切换 **`EN / 中文`** 与深浅色主题。
- **队长自主统筹模式（Captain Mode 四阶段闭环）**：下达一句高层目标，自动完成 **策略拆解 → 并发派单 → 自动巡检追问 → `0–100` 量化评分与总报告合成**，一键导出结构化 Markdown / JSON 交付物。
- **第二轮专注收口队列（Inbox-Zero Focus Queue）**：当多个智能体完成首轮推理并返回补充选项、追问或云端沙箱审批提示时，收拢进单一键盘驱动弹窗（`⌘/Ctrl + Enter` 发送并自动切下一位），告别多标签页来回切换。
- **进程级边界与 Fail-Closed 网络隔离**：每个会话拥有独立 Python Sidecar 子进程、独立 Chrome 用户目录（通过 CDP 自动同步目标 IANA 时区）以及规范化 `socks5h://` 远程解析路由；链路异常时严格断路拦截，绝不静默回退混淆出口。

---

## 工作台实景预览

### 1. 多智能体协同工坊与免账号一键沙盒
支持零账号秒开 5 智能体实战演示、一键识别本机浏览器登录态，或按需发起群发比稿（`Broadcast`）、列表分片（`Shard {{item}}`）、空闲择优（`Least-Busy`）与队长统筹（`Captain`）。

<p align="center">
  <img src="docs/images/workbench-captain.png" alt="缪缪世家多智能体工坊与队长派单界面" width="100%" />
</p>

### 2. 队长自主统筹（规划 -> 并行 -> 巡检 -> 量化评分总报告）
同屏对比各专职智能体产出的架构表、代码片段与审校清单，自动按 `0–100` 打分标星优胜方案，并生成可一键导出的高管汇总报告。

<p align="center">
  <img src="docs/images/captain-report.png" alt="队长模式四阶段流水线、评分榜与完整交付报告" width="100%" />
</p>

### 3. 第二轮专注处理队列（Inbox-Zero Focus Queue）
将所有待确认选项胶囊、补充输入与云电脑操作审批集中在单一专注窗口中，支持本机 AES-256-GCM 加密凭据快速填入与快捷键极速流转。

<p align="center">
  <img src="docs/images/focus-queue.png" alt="第二轮专注处理队列（Inbox-Zero Focus Queue）" width="100%" />
</p>

### 4. 智能体编队健康看板、备用池热切换与独立网络会话隔离
实时查看各智能体周额度进度、会话在线状态与出口网络诊断；单个会话暂停复核时自动触发熔断隔离，不阻塞并行批次，所有已完成文本、媒体与报告 **100% 持久化保存在本地 SQLite**。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/members-shield.png" alt="智能体编队健康度与备用池无缝切换" width="100%" />
    </td>
    <td width="50%">
      <img src="docs/images/proxy-purity.png" alt="独立网络会话隔离与出口链路时区诊断" width="100%" />
    </td>
  </tr>
</table>

---

## 快速上手（`npx` 一行启动或源码克隆）

### 环境要求
- **Node.js `>= 22.17.0`**（使用内置 `node:sqlite`，**无需 `npm install`**）
- **Python `3.11+`**（若已安装 `uv` 将自动极速构建，未安装则自动回退标准 `python3 -m venv`）
- **跨平台支持**：macOS、Linux、Windows 开箱即用（自动适配 Windows/Unix 虚拟环境路径与系统钥匙串 / `0600` 本地主密钥）

### 方式一：`npx` 一行命令免克隆启动（推荐）
```bash
npx -y github:lida408/muse-family
```
启动后浏览器访问 **`http://127.0.0.1:4321`**，即可直接点击 **`⚡ 免账号一键体验 5 智能体队长实战`** 或 **`🔍 自动识别本机浏览器会话`**。

### 方式二：克隆源码与运行测试套件
```bash
git clone https://github.com/lida408/muse-family.git
cd muse-family

# 初始化项目内隔离 .venv（安装 muse-cli、curl-cffi 与 pyyaml）
npm run setup:python

# 运行零依赖原生 node:test 自动化测试
npm test

# 启动本地工作台（http://127.0.0.1:4321）
npm start
```

> **可选浏览器会话桥接扩展**：在 `chrome://extensions` 开启开发者模式，加载仓库内 `chrome-extension/` 目录（约 40 行纯原生可读 JS），即可一键同步当前浏览器的 `muse.ai` 会话至本机保险库。

---

## 原生 MCP Server 接入（Claude Code / Codex / Cursor / Antigravity）

在工作台 **「网络与设置 -> 安全 & MCP 联动」**（英文界面：**`Network & Settings -> Security & MCP`**）中可一键复制带本机 Token 的配置片段，直接粘贴到你的 IDE 或编码 Agent 中：

### 免克隆 `npx` MCP 配置
```json
{
  "mcpServers": {
    "musefleet": {
      "command": "npx",
      "args": ["-y", "github:lida408/muse-family", "mcp"],
      "env": {
        "MUSEHUB_URL": "http://127.0.0.1:4321",
        "MUSEHUB_TOKEN": "YOUR_LOCAL_API_TOKEN"
      }
    }
  }
}
```

### 本地源码克隆 MCP 配置
```json
{
  "mcpServers": {
    "musefleet": {
      "command": "node",
      "args": ["/你的绝对路径/muse-family/server/mcp-server.mjs"],
      "env": {
        "MUSEHUB_URL": "http://127.0.0.1:4321"
      }
    }
  }
}
```
*（同机源码模式下若省略 `MUSEHUB_TOKEN`，`server/mcp-server.mjs` 会通过本机保险库自动读取本地回环 Token。）*

### 10 个标准 MCP 工具一览
| 工具名称 | 功能说明 |
| :--- | :--- |
| `muse_list_accounts` | 查询在线与备用智能体健康度、周额度百分比与会话路由状态 |
| `muse_check_account` | 实时检测指定智能体的出口链路诊断与 `muse.ai` 会话连通性 |
| `muse_refresh_quotas` | 并行刷新全队实时官方周额度与重置周期 |
| `muse_dispatch_task` | 向指定或最空闲智能体派发单任务（支持等待媒体产物下载落盘） |
| `muse_dispatch_batch` | 并发执行 `broadcast`、`shard`（`{{item}}`）、`least_busy` 或 `captain` 队长模式 |
| `muse_get_batch` / `muse_list_batches` | 读取队长拆解方案、各成员交付全文、`0–100` 评分排名与本地媒体路径 |
| `muse_export_batch` | 一键导出结构化 Markdown 批次总报告 |
| `muse_list_approvals` / `muse_decide_approval` | 查看并决策（`allow_once` / `allow_always` / `deny`）云端沙箱待审批操作 |

---

## 方案对比

| 核心维度 | 缪缪世家 (`MuseFamily / MuseFleet MCP`) | 第三方云端托管工具 | 单会话 CLI / 手动切浏览器 |
| :--- | :---: | :---: | :---: |
| **0 账号 10 秒实机沙盒体验** | 原生内置（`POST /api/demo/run`） | 无 | 仅终端或无 |
| **单账号多角色评审团模式** | 原生支持（`架构 · 实现 · 审校`） | 无 | 单线程串行问答 |
| **会话凭据与数据归属** | **100% 本机加密**（AES-256-GCM + Keychain） | 需上传至他人服务器 | 本机浏览器或磁盘 |
| **进程级边界与网络隔离** | 独立 Python Sidecar + Fail-Closed `socks5h://` | 共享远程出口池 | 手动维护多窗口易混淆 |
| **队长自主拆单与 `0–100` 评分** | 内置四阶段自动化流水线 | 无 | 无 |
| **第二轮专注收口与云沙箱审批** | 单一弹窗快捷键极速批处理 | 无 | 多标签页逐个排查 |
| **原生 Stdio MCP 协议支持** | 10 个标准工具（`musefleet-mcp`） | 封闭网页界面 | 无标准多智能体编排 |
| **JS 第三方依赖与开源协议** | **0 npm 依赖 · MIT 宽松开源** | 闭源黑盒 | 依具体工具而定 |

---

## 隔离与安全架构

```mermaid
flowchart LR
    UI["中英双语 Web 工坊 / MCP 客户端<br/>(仅 127.0.0.1 + Bearer Token)"] --> GW["Node.js 22+ 本地网关<br/>(0 npm 依赖 · MIT 开源)"]
    GW --> DEMO["免账号沙盒引擎<br/>(5 智能体实时 SSE 演示流)"]
    GW --> DB["SQLite + AES-256-GCM 保险库<br/>(系统钥匙串 / 0600 主密钥)"]
    GW --> P1["独立 Sidecar 进程 #1<br/>(隔离环境 + 会话 A)"]
    GW --> PN["独立 Sidecar 进程 #N<br/>(隔离环境 + 会话 N)"]
    P1 --> PX1["独立路由 #1 (socks5h://)<br/>Fail-Closed 断路保护 · 时区同步"]
    PN --> PXN["独立路由 #N (socks5h://)<br/>Fail-Closed 断路保护 · 时区同步"]
    PX1 --> MUSE["Meta Muse 云端沙箱 (muse.ai)"]
    PXN --> MUSE
```

---

## 开源协议与合规声明

- **开源协议**：本项目自 `v1.1.0` 起采用宽松的 **[MIT License](LICENSE)** 开源，个人开发者、学术研究与商业团队均可自由使用、修改与集成。
- **独立与合规声明**：缪缪世家（`MuseFamily / MuseFleet MCP`）为独立开源的本地多智能体协同与 MCP 编排工具，与 Meta Platforms, Inc. 无任何官方隶属或背书关系。请使用者遵守目标平台服务条款与当地法律法规。

---

<div align="center">
  <strong>如果「缪缪世家 · MuseFamily (MuseFleet MCP)」帮你省下了多智能体协作与 MCP 接入时间，欢迎前往 <a href="https://github.com/lida408/muse-family">★ GitHub 点亮一颗 Star</a> 支持开源！</strong>
</div>
