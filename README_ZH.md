<div align="center">

<img src="docs/assets/logo.svg" alt="缪缪世家 Logo" width="92" height="92" />

<h1>缪缪世家 · MuseFamily</h1>

<p><strong>100% 本地运行、进程级隔离的 Meta Muse (<code>muse.ai</code>) 多智能体指挥台与原生 MCP Server</strong></p>
<p><em>零 npm 依赖 · AES-256-GCM + Keychain 本地加密 · 队长自主统筹模式 · 支持 Claude Code / Codex / Cursor</em></p>

<p>
  <a href="https://github.com/lida408/muse-family/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lida408/muse-family/ci.yml?branch=main&style=flat-square&label=CI&color=2B6B4F" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-C96442?style=flat-square" alt="AGPL-3.0 License" /></a>
  <img src="https://img.shields.io/badge/npm_%E4%BE%9D%E8%B5%96-0-2B6B4F?style=flat-square" alt="零 npm 依赖" />
  <img src="https://img.shields.io/badge/%E5%8A%A0%E5%AF%86-AES--256--GCM-1E1D1B?style=flat-square" alt="AES-256-GCM" />
  <img src="https://img.shields.io/badge/MCP-Ready-C96442?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.17-54514A?style=flat-square" alt="Node 22+" />
  <a href="https://www.tensorblock.co/mcp/servers/github-lida408-muse-family-f3ae1915"><img src="https://mcp-index.tensorblock.co/v1/servers/github-lida408-muse-family-f3ae1915/badge.svg" alt="Indexed on TensorBlock MCP Index" /></a>
</p>

<p>
  <a href="README.md">English</a> · <strong>简体中文</strong> · <a href="https://lida408.github.io/muse-family/zh/">中文官网</a> · <a href="https://lida408.github.io/muse-family/llms.txt">llms.txt</a>
</p>

<br />

<img src="docs/images/workbench-captain.png" alt="缪缪世家工作台（队长带队模式）" width="100%" />

<p>
  <a href="https://github.com/lida408/muse-family/releases/tag/v1.0.0"><strong>观看 4 套风格官方宣传片（v1.0.0 Release · 中英 8 支 1080p 全收录）→</strong></a>
</p>

</div>

---

## 为什么做「缪缪世家」？

单个 Meta Muse Agent 已经足够好用，但当你同时调度 **10 个、20 个甚至 50 个 Muse 账号**并发干活时，立刻会撞上四堵墙：
1. **隐私不放心**：第三方云端叠号 SaaS 要求你把 Cookie 交到别人服务器，资产安全完全失控。
2. **环境串味与连坐风控**：同出口 IP、同浏览器指纹、瞬时并发轰炸极易批量触发风控验证。
3. **第二轮手忙脚乱**：群发很爽，但 20 个号同时弹出追问、云电脑操作审批或安全输入卡时，来回切窗口直接崩溃。
4. **坏号丢成果**：一旦某个号需要验证或退场，过去生成的脚本、成片与对话记录随之散落丢失。

**缪缪世家（MuseFamily）** 将全套能力彻底收敛到你自己的本机：

- **零云端托管 · 零 npm 第三方依赖**：后端纯基于 Node.js 22+ 原生模块（`node:sqlite`、`node:http`、`node:crypto`）构建，仅监听 `127.0.0.1`，零遥测、零供应链隐患。
- **OS 进程级隔离 + Fail-Closed 断路器**：每个账号运行在独立的 Python Sidecar 子进程与独立 Chrome 资料库中，强制升级 `socks5h://` 防 DNS 泄漏；代理不可达直接阻断，**绝不静默回退暴露本机真实 IP**。
- **队长自主带队（Captain Mode）**：指定一名队长自动规划命名与分工、全军并行执行、自动巡检反问与纠偏、按 0–100 评分并自动标星优胜者，最终出具一份高管级总汇报。
- **第二轮专注收口流（Inbox-Zero Focus Queue）**：像 Superhuman 一样把所有待拍板成员、原生选项按钮、云电脑审批与加密预填卡收进单一弹窗，逐个击破秒清待办。
- **反风控护盾 + 人性化引导复活 + 预备役热切换**：内置住宅 / 移动 / 机房 IP 纯度体检、自动风控熔断隔离、独享 Chrome 时区/语言自动对齐、预备役一键无缝顶替（**100% 永久保留所有历史成果与视频成片**）。

---

## 核心方案对比

| 核心能力 | 缪缪世家（本地开源） | 云端 SaaS 叠号工具 | 手动多开浏览器窗口 |
| :--- | :---: | :---: | :---: |
| **Cookie 凭据 100% 留在本机** | 是（AES-256-GCM + Keychain） | 否（需上传至第三方云端） | 是 |
| **每号独立进程 + Fail-Closed 独立代理** | 是（强制 `socks5h://` 防泄漏） | 共享云端机房出口 | 极易串环境 |
| **队长自动统筹 / 命名 / 巡检 / 评分** | 原生 4 阶段闭环 | 无 | 无 |
| **第二轮专注队列 + 原位加密预填** | 原生内置 | 无 | 来回切标签页崩溃 |
| **IP 纯度雷达 + Chrome 时区自动对齐** | 原生内置（住宅/移动/机房） | 黑盒不可见 | 手动折腾 |
| **预备役一键顶替 & 成果 100% 保留** | 原生内置 | 封号即丢记录 | 退出即散落 |
| **原生 MCP Server（Claude / Codex / IDE）** | 原生 `stdio` 接入 | 封闭界面 | 无 |
| **前端与服务端 npm 依赖数量** | **0 个第三方包** | 闭源黑盒 | N/A |

---

## 功能实景预览

### 1. 队长自主带队（规划 -> 并行 -> 巡检 -> 评分总汇报）
只需对队长下达一句团队总目标，系统自动完成四阶段闭环：自主制定策略并解决命名冲突、并发派发给全部隔离队员、后台自动巡检并拍板反问、对全员交付打分标星并导出 Markdown / JSON 总报告。

<p align="center">
  <img src="docs/images/captain-report.png" alt="队长模式 4 阶段流水线与评分榜" width="100%" />
</p>

### 2. 第二轮专注处理队列（Inbox-Zero Focus Queue）
再也不用在一屏 20 张卡片之间来回滚动找谁在反问。点击「逐个处理待办」，系统依次呈现每位卡住的成员，支持**点击 Muse 原生选项直发**、快捷回话模板、原地批准云电脑操作以及本机加密预填本，按 `⌘ + Enter` 发送后自动切到下一位。

<p align="center">
  <img src="docs/images/focus-queue.png" alt="第二轮专注处理队列" width="100%" />
</p>

### 3. 家族军团看板、自动风控熔断与引导复活向导
一目了然掌握每位成员的官方实时周余量、附赠 Token 额度与出口 IP 纯度。遇到安全复核自动熔断保护（绝不拖累全军），点「一键复活」直接展示该号专属邮箱（自动复制）、AES-256-GCM 加密保管的收件链接、顺手切换住宅代理，并拉起**自动对齐目标地区时区**的独立 Chrome 窗口。

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/members-shield.png" alt="家族成员与风控熔断保护" width="100%" />
    </td>
    <td width="50%">
      <img src="docs/images/revival-assistant.png" alt="引导复活向导弹窗" width="100%" />
    </td>
  </tr>
</table>

### 4. IP 纯度体检雷达与 Clash 独立副进程分流
批量检测代理池出口是干净的 **住宅/ISP**、**移动网络** 还是高风控 **机房 IP**，并记录对应 ASN 与 IANA 时区。支持只读方式读取 Clash 节点，在本机启动严格隔离的副进程分流端口（`127.0.0.1:17901+`，关闭 TUN/LAN，绝不修改主网络代理、DNS 或防火墙）。

<p align="center">
  <img src="docs/images/proxy-purity.png" alt="IP 纯度雷达与独立代理池" width="100%" />
</p>

---

## 隔离与安全架构

```mermaid
flowchart LR
    UI["Web 控制台 / MCP 客户端<br/>(仅 127.0.0.1 + Bearer Token)"] --> GW["Node.js 22+ 本地网关<br/>(零第三方 npm 依赖)"]
    GW --> DB["SQLite + AES-256-GCM 保险库<br/>(macOS Keychain / 0600 主密钥)"]
    GW --> P1["独立 Sidecar 进程 #1<br/>(隔离环境 + Cookie A)"]
    GW --> P2["独立 Sidecar 进程 #2<br/>(隔离环境 + Cookie B)"]
    GW --> PN["独立 Sidecar 进程 #N<br/>(隔离环境 + Cookie N)"]
    P1 --> PX1["独立代理 #1 (socks5h://)<br/>断路防泄漏 · 美国住宅"]
    P2 --> PX2["独立代理 #2 (socks5h://)<br/>断路防泄漏 · 日本住宅"]
    PN --> PXN["独立代理 #N (socks5h://)<br/>断路防泄漏 · 欧洲住宅"]
    PX1 --> MUSE["Meta Muse 云端电脑"]
    PX2 --> MUSE
    PXN --> MUSE
```

---

## 3 分钟快速上手

### 环境要求
- **Node.js `>= 22.17.0`**（原生内置 `node:sqlite`，**无需 `npm install`**）
- **Python `3.11+`**（推荐使用 [`uv`](https://docs.astral.sh/uv/) 管理隔离虚拟环境）
- **Google Chrome**（可选，用于单号独立窗口可视化登录与引导复活）

### 1. 克隆项目并初始化隔离 Python 环境
```bash
git clone https://github.com/lida408/muse-family.git
cd muse-family

# 自动创建项目内 .venv 并安装 muse-cli 与 curl-cffi
npm run setup:python
```

### 2. 运行零依赖测试套件验证环境
```bash
npm test
```

### 3. 启动本地指挥台
```bash
npm start
```
浏览器访问 **`http://127.0.0.1:4321`** 即可开始使用。

> **可选 Chrome 一键导号扩展**：在 `chrome://extensions` 开启「开发者模式」，点「加载未打包的扩展程序」选中本仓库的 `chrome-extension/` 目录（仅 40 行纯原生 JS），即可一键将当前已登录的 Muse 号导入指挥台。

---

## MCP 接入配置（Antigravity / Claude / Codex / Cursor）

在「网络与设置 -> 安全 & MCP 联动」中可一键复制带本机真实 Token 的配置，粘贴进任意支持 MCP 的客户端即可在日常编码或创作项目里直接调度全员：

```json
{
  "mcpServers": {
    "musehub": {
      "command": "node",
      "args": ["/你的绝对路径/muse-family/server/mcp-server.mjs"],
      "env": {
        "MUSEHUB_URL": "http://127.0.0.1:4321",
        "MUSEHUB_TOKEN": "YOUR_LOCAL_API_TOKEN"
      }
    }
  }
}
```

---

## 常见问题（FAQ）

### 如何在不上传 Cookie 给第三方网站的前提下，本机同时管理多个 Meta Muse（`muse.ai`）？
缪缪世家完全运行在本机 `127.0.0.1:4321`，后端零第三方 `npm` 依赖、零遥测。所有登录态与敏感凭据通过 **AES-256-GCM + macOS Keychain**（或 `0600` 本地密钥）加密存储，每个成员独占独立的 Python Sidecar 进程与防 DNS 泄漏的 `socks5h://` 断路代理。

### 怎么把 Meta Muse 接到 Claude Code、Claude Desktop、Codex 或 Cursor 里用？
项目自带零依赖原生 `stdio` MCP Server（`server/mcp-server.mjs`），提供账号健康体检、实时周额度刷新、单任务智能路由、并发群发/分片/队长统筹、报告导出与云电脑审批等 10 个标准工具，在控制台「网络与设置 -> 安全 & MCP 联动」中可一键复制完整配置。

### 如果某个成员中途触发复核，之前生成的视频和对话记录会丢失吗？
不会。所有历史回复、本地下载的成片与批次报告都会 100% 保存在本地 SQLite 中。自动熔断会第一时间隔离异常成员不拖慢全队，你可以一键切换预备役顶替，或通过引导复活向导从容恢复。

### 为什么坚持做到「零第三方 npm 依赖」？
掌管本地 AI 凭据的工具越纯净越让人放心。后端纯用 Node.js 22+ 内置模块（`node:sqlite`、`node:http`、`node:crypto`）构建，没有庞大的 `node_modules` 供应链风险，源码轻量透明、随时可逐行审计。

---

## 开源协议与合规声明

- **开源协议**：本项目采用 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 协议开源。欢迎个人与团队免费学习、自部署与二次开发；如基于本项目修改并对外提供网络/SaaS 服务，请遵守 AGPL-3.0 协议同等开源全部修改源码。
- **免责与合规声明**：MuseFamily 为独立本地多智能体编排工具，与 Meta Platforms, Inc. 无任何官方隶属或背书关系。请使用者严格遵守目标平台服务条款与所在地区法律法规，切勿用于绕过平台安全校验或实施任何滥用行为。

---

<div align="center">
  <sub>如果「缪缪世家」帮你省下了成倍的切换与调度时间，欢迎点亮右上角的 Star 支持我们！</sub>
</div>
