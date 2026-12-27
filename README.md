<div align="center">

<img src="docs/assets/logo.svg" alt="MuseFamily Logo" width="92" height="92" />

<h1>MuseFamily (缪缪世家)</h1>

<p><strong>Command an isolated fleet of 20+ Meta Muse (<code>muse.ai</code>) AI agents from one calm, local-first workbench.</strong></p>
<p><em>Zero npm dependencies · AES-256-GCM + Keychain Vault · Autonomous Captain Mode · Native MCP Server for Claude Code / Codex / Cursor</em></p>

<p>
  <a href="https://github.com/lida408/muse-family/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lida408/muse-family/ci.yml?branch=main&style=flat-square&label=CI&color=2B6B4F" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-C96442?style=flat-square" alt="AGPL-3.0 License" /></a>
  <img src="https://img.shields.io/badge/npm_dependencies-0-2B6B4F?style=flat-square" alt="Zero npm Dependencies" />
  <img src="https://img.shields.io/badge/Encryption-AES--256--GCM-1E1D1B?style=flat-square" alt="AES-256-GCM" />
  <img src="https://img.shields.io/badge/MCP-Ready-C96442?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.17-54514A?style=flat-square" alt="Node 22+" />
  <a href="https://www.tensorblock.co/mcp/servers/github-lida408-muse-family-f3ae1915"><img src="https://mcp-index.tensorblock.co/v1/servers/github-lida408-muse-family-f3ae1915/badge.svg" alt="Indexed on TensorBlock MCP Index" /></a>
</p>

<p>
  <strong>English</strong> · <a href="README_ZH.md">简体中文</a> · <a href="https://lida408.github.io/muse-family/">Docs Website</a> · <a href="https://lida408.github.io/muse-family/llms.txt">llms.txt</a>
</p>

<br />

<img src="docs/images/workbench-captain.png" alt="MuseFamily Workbench in Captain Mode" width="100%" />

<p>
  <a href="https://github.com/lida408/muse-family/releases/tag/v1.0.0"><strong>Watch the 4 Official Launch Films (v1.0.0 Release · EN &amp; 中文 · 8 Videos) →</strong></a>
</p>

</div>

---

## Why MuseFamily?

Running one Meta Muse agent is great. Running **10, 20, or 50 Muse agents in parallel** usually turns into a nightmare of cookie collisions, shared-IP checkpoints, chaotic follow-up tabs, and shady cloud SaaS wrappers asking you to upload your session cookies to someone else's server.

**MuseFamily** solves the entire multi-agent lifecycle **100% locally on your own machine**:

- **Zero Cloud Custody & Zero npm Bloat**: Built exclusively on Node.js 22+ native APIs (`node:sqlite`, `node:http`, `node:crypto`, `node:child_process`) — **zero third-party `npm` packages**, zero telemetry, `127.0.0.1`-only binding.
- **Process-Level Isolation + Fail-Closed Networking**: Every account runs inside its own dedicated Python sidecar process with an isolated memory space, isolated proxy (`socks5h://` DNS-leak safe), and isolated Chrome profile with auto-aligned IANA timezone & locale. If a proxy drops, requests fail closed — **never silently leaking your host IP**.
- **Autonomous Captain Mode**: Pick one Captain agent to plan, assign unique non-colliding identities/subtasks, dispatch the squad in parallel, review follow-up questions automatically, score every deliverable, auto-star the winners, and write an Executive Report.
- **Inbox-Zero Round-2 Focus Queue**: When 20 agents finish Round 1 and ask clarifying questions or request cloud-computer approvals, clear the entire batch in seconds with a Superhuman-style Focus Queue, 1-click native option pills, and in-place encrypted credential autofill.
- **Anti-Risk Shields & Guided Revival**: Built-in Residential / Mobile / Datacenter IP purity radar, automatic circuit breaker for flagged accounts, staggered dispatch, hot-swap Reserve Pool (with **100% history preservation**), and a step-by-step Revival Assistant.

---

## MuseFamily vs. Alternatives

| Capability | MuseFamily (Local Open Source) | Cloud SaaS Multi-Account Tools | Manual Browser Tabs |
| :--- | :---: | :---: | :---: |
| **Session Cookies Stay 100% Local** | Yes (AES-256-GCM + Keychain) | No (uploaded to 3rd-party servers) | Yes |
| **Per-Account OS Process & Proxy Isolation** | Yes (Fail-Closed `socks5h://`) | Shared cloud egress pools | Manual & error-prone |
| **Autonomous Captain Planning & Scoring** | Built-in 4-stage pipeline | No | No |
| **Round-2 Inbox-Zero Focus Queue** | Built-in | No | Painful tab switching |
| **IP Purity Radar & Timezone Auto-Sync** | Built-in (Residential vs Datacenter) | Rarely transparent | Manual |
| **Reserve Pool + 100% History Retention** | Built-in hot-swap | Account loss = lost work | Lost on logout |
| **Native MCP Server (Claude / Codex / IDE)** | Built-in (`stdio`) | Locked UI | No |
| **Supply-Chain Risk (`node_modules`)** | **0 npm dependencies** | Closed source | N/A |

---

## Feature Tour

### 1. Autonomous Captain Mode (Plan -> Dispatch -> Review -> Score)
Hand a single high-level objective to your Captain. MuseFamily orchestrates the full 4-stage loop: structured strategy breakdown, parallel squad execution across isolated sidecars, autonomous review rounds, ranked scoring (`0–100`), automatic starring of top outputs, and one-click Markdown / JSON export.

<p align="center">
  <img src="docs/images/captain-report.png" alt="Captain Mode 4-Stage Pipeline and Scoreboard" width="100%" />
</p>

### 2. Round-2 Inbox-Zero Focus Queue
Broadcasting a prompt is easy; handling 20 simultaneous replies is where teams burn out. The Focus Queue pulls every pending decision, cloud-computer approval, native Muse option button, and encrypted Secure Input card into one keyboard-driven modal (`Cmd/Ctrl + Enter` sends and advances automatically).

<p align="center">
  <img src="docs/images/focus-queue.png" alt="Round-2 Inbox-Zero Focus Queue" width="100%" />
</p>

### 3. Fleet Health, Reserve Pool & Guided Revival Assistant
Monitor real-time weekly quota bars, bonus token allocations, and exit IP purity at a glance. If an account triggers a verification checkpoint, the automatic circuit breaker isolates it immediately so the rest of your fleet never slows down — while preserving **100% of completed deliverables, media files, and chat logs**. Swap in a Reserve member in one click, or walk through the Guided Revival modal (auto-copies email, displays encrypted inbox link, swaps proxy on the spot, and launches timezone-aligned Chrome).

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/members-shield.png" alt="Fleet Members and Circuit Breaker" width="100%" />
    </td>
    <td width="50%">
      <img src="docs/images/revival-assistant.png" alt="Guided Revival Assistant Modal" width="100%" />
    </td>
  </tr>
</table>

### 4. IP Purity Radar & Isolated Clash Multi-Port Splitter
Detect whether every proxy exits on a clean **Residential / ISP**, **Mobile**, or high-risk **Datacenter** IP before binding accounts. Optionally spin up an isolated secondary `verge-mihomo` port splitter (`127.0.0.1:17901+`, `tun: false`, `allow-lan: false`, never mutating your host proxy, DNS, or firewall).

<p align="center">
  <img src="docs/images/proxy-purity.png" alt="IP Purity Radar and Isolated Proxy Pool" width="100%" />
</p>

---

## Isolation & Security Architecture

```mermaid
flowchart LR
    UI["Web Console / MCP Client<br/>(127.0.0.1 + Bearer Token)"] --> GW["Node.js 22+ Local Gateway<br/>(Zero npm Dependencies)"]
    GW --> DB["SQLite + AES-256-GCM Vault<br/>(macOS Keychain / 0600 Master Key)"]
    GW --> P1["Sidecar Process #1<br/>(Isolated Env + Cookie A)"]
    GW --> P2["Sidecar Process #2<br/>(Isolated Env + Cookie B)"]
    GW --> PN["Sidecar Process #N<br/>(Isolated Env + Cookie N)"]
    P1 --> PX1["Proxy #1 (socks5h://)<br/>Fail-Closed · US Residential"]
    P2 --> PX2["Proxy #2 (socks5h://)<br/>Fail-Closed · JP Residential"]
    PN --> PXN["Proxy #N (socks5h://)<br/>Fail-Closed · EU Residential"]
    PX1 --> MUSE["Meta Muse Cloud VMs"]
    PX2 --> MUSE
    PXN --> MUSE
```

### Security Invariants
- **Localhost-only surface**: HTTP server binds strictly to `127.0.0.1`, guarded by a cryptographically random Bearer token (`0600`) plus strict Origin/Host checks.
- **Encrypted at rest**: Session cookies, proxy credentials, prefill vault passwords, and verification pickup URLs are encrypted with **AES-256-GCM** using a master key stored in macOS Keychain (or `0600` local keyfile on Linux/Windows). Plaintext secrets never touch SQLite or command-line arguments.
- **Process & browser boundary**: Each account gets its own Python subprocess (`sidecar/muse_worker.py`) and dedicated Chrome `--user-data-dir` synced via CDP `Emulation.setTimezoneOverride` to the proxy's IANA timezone.
- **Zero telemetry**: No analytics, no crash reporters, no external control plane.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.17.0`** (uses built-in `node:sqlite`, zero `npm install` needed!)
- **Python `3.11+`** (recommended via [`uv`](https://docs.astral.sh/uv/))
- **Google Chrome** (optional, for isolated visual login & Guided Revival)

### 1. Clone & Install Python Sidecar
```bash
git clone https://github.com/lida408/muse-family.git
cd muse-family

# Creates isolated .venv with muse-cli + curl-cffi
npm run setup:python
```

### 2. Verify Everything Locally
```bash
npm test
```

### 3. Launch the Workbench
```bash
npm start
```
Open **`http://127.0.0.1:4321`** in your browser.

> **Optional Chrome Extension**: Load `chrome-extension/` as an unpacked extension in `chrome://extensions` to import your currently signed-in Meta Muse session in one click (40 lines of readable vanilla JS).

---

## MCP Server Integration

Control your entire MuseFamily fleet directly from **Claude Code**, **Claude Desktop**, **OpenAI Codex**, **Cursor**, or **Antigravity** over `stdio`:

```json
{
  "mcpServers": {
    "musehub": {
      "command": "node",
      "args": ["/absolute/path/to/muse-family/server/mcp-server.mjs"],
      "env": {
        "MUSEHUB_URL": "http://127.0.0.1:4321",
        "MUSEHUB_TOKEN": "YOUR_LOCAL_API_TOKEN"
      }
    }
  }
}
```

You can copy the exact pre-filled config with your local token inside **Settings -> Security & MCP**.

### Exposed MCP Tools
| Tool | Purpose |
| :--- | :--- |
| `muse_list_accounts` | Inspect active & reserve fleet health, quota %, and exit region |
| `muse_check_account` | Verify a specific account's proxy exit IP and Meta Muse session health |
| `muse_refresh_quotas` | Fast parallel refresh of real-time weekly quota & reset schedule across all accounts |
| `muse_dispatch_task` | Send a single task to a specific account or auto-pick the least-busy / highest-quota agent |
| `muse_dispatch_batch` | Concurrent `broadcast`, `shard` (`{{item}}`), `least_busy`, or `captain` execution |
| `muse_get_batch` / `muse_list_batches` / `muse_export_batch` | Inspect Captain strategy, rankings, task replies, downloaded media paths, and Markdown reports |
| `muse_list_approvals` / `muse_decide_approval` | Review and approve/deny cloud-computer egress or action prompts |

---

## Project Structure

```text
muse-family/
├── server/
│   ├── index.mjs          # Zero-dep HTTP API, SSE bus, static asset server
│   ├── db.mjs             # Native node:sqlite persistence & schema migrations
│   ├── vault.mjs          # AES-256-GCM encryption + macOS Keychain integration
│   ├── dispatcher.mjs     # Broadcast / Shard / Captain Mode 4-stage engine
│   ├── worker-pool.mjs    # Isolated per-account Python sidecar pool
│   ├── proxy.mjs          # socks5h:// normalizer, masking & conflict detector
│   ├── chrome-login.mjs   # Per-account Chrome launcher with CDP timezone sync
│   ├── clash-router.mjs   # Optional isolated secondary port splitter
│   └── mcp-server.mjs     # Stdio Model Context Protocol server
├── sidecar/
│   └── muse_worker.py     # Persistent per-account JSON-RPC worker + IP purity probe
├── web/                   # Vanilla ES-module warm editorial UI + bespoke SVG icons
├── chrome-extension/      # 40-line local 1-click session importer
├── tests/                 # Zero-dep native node:test suite
└── docs/                  # Brand SVG mark & sanitized Retina screenshots
```

---

## Frequently Asked Questions (FAQ)

### How do I manage multiple Meta Muse (`muse.ai`) accounts safely without uploading cookies?
MuseFamily runs 100% locally on `127.0.0.1:4321` with zero third-party `npm` dependencies and zero telemetry. Session cookies and secrets are encrypted on disk with **AES-256-GCM** using a master key in macOS Keychain (or a `0600` local keyfile), and each account executes inside its own dedicated Python sidecar process over a fail-closed `socks5h://` proxy.

### Can I connect Meta Muse (`muse.ai`) to Claude Code, Claude Desktop, OpenAI Codex, or Cursor via MCP?
Yes. MuseFamily ships with a zero-dependency JSON-RPC 2.0 `stdio` MCP server (`server/mcp-server.mjs`) exposing 10 tools (`muse_list_accounts`, `muse_refresh_quotas`, `muse_dispatch_task`, `muse_dispatch_batch`, `muse_get_batch`, `muse_export_batch`, `muse_list_approvals`, `muse_decide_approval`, etc.). You can delegate single tasks or full Autonomous Captain squads straight from your coding agent or IDE.

### What happens to generated videos, deliverables, and chat logs if an account pauses for verification?
Nothing is lost. Every completed reply, downloaded media file, and batch report stays persisted in your local SQLite database. The automatic circuit breaker isolates the paused account so parallel batches keep moving, and you can hot-swap a Reserve Pool account in one click or restore the account with the Guided Revival Assistant.

### Why is MuseFamily built with zero npm dependencies?
An orchestrator holding local AI credentials should minimize its attack surface. Relying solely on Node.js 22+ built-in APIs (`node:sqlite`, `node:http`, `node:crypto`, `node:child_process`) removes `node_modules` supply-chain risk, installs instantly, and makes the entire server easy to audit line by line.

---

## License & Responsible Use

- **License**: Released under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**. You are free to inspect, run, modify, and self-host MuseFamily; any modified version deployed as a network service must also release its full source code under AGPL-3.0.
- **Disclaimer**: MuseFamily is an independent, local-first orchestration tool not affiliated with or endorsed by Meta Platforms, Inc. Users are solely responsible for complying with Meta Muse's Terms of Service and applicable local laws. Never use this software to evade platform security controls or abuse third-party services.

---

<div align="center">
  <sub>Crafted for builders who want calm control over multi-agent scale. If MuseFamily saves you hours, consider giving it a Star.</sub>
</div>
