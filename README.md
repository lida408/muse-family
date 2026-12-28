<div align="center">

<img src="docs/assets/logo.svg" alt="MuseFamily (MuseFleet MCP) Logo" width="92" height="92" />

<h1>MuseFamily (MuseFleet MCP)</h1>

<p><strong>Local-First Multi-Agent Studio &amp; Native Stdio MCP Server for Meta Muse (<code>muse.ai</code>) · 缪缪世家</strong></p>
<p><em>1-Command <code>npx</code> Launch · 0-Account Live Sandbox Demo · 1-Account Multi-Role Squad · 20+ Agent Isolated Fleet · Claude Code / Codex / Cursor MCP</em></p>

<p>
  <a href="https://github.com/lida408/muse-family/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/lida408/muse-family/ci.yml?branch=main&style=flat-square&label=CI&color=2B6B4F" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2B6B4F?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/version-v1.1.0-C96442?style=flat-square" alt="v1.1.0" />
  <img src="https://img.shields.io/badge/0_npm_deps-Node_22%2B-1E1D1B?style=flat-square" alt="0 npm deps" />
  <img src="https://img.shields.io/badge/MCP-Ready_(10_Tools)-C96442?style=flat-square" alt="MCP Ready" />
  <img src="https://img.shields.io/badge/npx-1--command-2B6B4F?style=flat-square" alt="npx 1-command" />
  <a href="https://github.com/lida408/muse-family/stargazers"><img src="https://img.shields.io/github/stars/lida408/muse-family?style=flat-square&color=C96442" alt="GitHub Stars" /></a>
</p>

<p>
  <strong>English</strong> · <a href="README_ZH.md">简体中文</a> · <a href="https://lida408.github.io/muse-family/">Live Docs &amp; Motion Demo</a> · <a href="https://lida408.github.io/muse-family/llms.txt">llms.txt</a>
</p>

</div>

```bash
npx -y github:lida408/muse-family
```

<div align="center">
  <sub>Zero clone · Zero <code>npm install</code> · Auto-bootstraps isolated Python <code>.venv</code> · Opens <code>http://127.0.0.1:4321</code> with an instant 5-Agent Sandbox Demo</sub>
</div>

<br />

<p align="center">
  <img src="docs/assets/hero-demo-en.gif" alt="MuseFamily 5-Agent Captain Mode Live Demo" width="100%" />
</p>

---

## Built for 0, 1, or 20+ Accounts

Most multi-agent tools fail on one of two extremes: either they demand 20 pre-configured accounts before showing a single screen of value, or they ask you to upload session cookies to someone else's cloud wrapper. **MuseFamily (`MuseFleet MCP`)** runs **100% locally on `127.0.0.1`** and scales cleanly across every developer tier:

| Your Setup | What Unlocks Out of the Box |
| :--- | :--- |
| **0 Accounts (Just Exploring)** | Click **`⚡ Live 5-Agent Sandbox Demo`** at `http://127.0.0.1:4321`. Watch Captain Mode plan, dispatch 5 specialist agents (`Nova-Arch`, `Nova-Build`, `Nova-Audit`, `Nova-Growth`, `Nova-QA`), stream real architecture &amp; code deliverables, score outputs `0–100`, and synthesize an Executive Report in **~10 seconds** — zero login required. |
| **1 Account (Solo Builder)** | Click **`🔍 Auto-Detect Local Browser Session`** to import your signed-in local `muse.ai` browser session in 1 click. Run **Single-Account Multi-Role Squad** (`Architect · Builder · Reviewer`) for structured 3-angle critique &amp; synthesis, or delegate background research &amp; cloud-VM tasks straight from **Claude Code, Codex, or Cursor** via stdio MCP (`musefleet-mcp`). |
| **2–20+ Accounts (Team &amp; Studio Fleet)** | Dedicated OS-level Python sidecar process per agent, **AES-256-GCM + OS Keychain** encrypted local vault, Superhuman-style **Round-2 Inbox-Zero Focus Queue** (`Cmd/Ctrl + Enter`), standby reserve hot-swap with 100% SQLite deliverable retention, and fail-closed `socks5h://` isolated session routing. |

---

## Why Builders Choose MuseFamily (`MuseFleet MCP`)

- **Zero Cloud Custody &amp; Zero npm Dependencies**: Built exclusively on Node.js 22+ native modules (`node:sqlite`, `node:http`, `node:crypto`, `node:child_process`) — **0 third-party `npm` packages**, zero `node_modules` supply-chain surface, zero telemetry, strict `127.0.0.1` loopback binding.
- **Full Bilingual (`EN / 中文`) Workbench**: Crisp English and Simplified Chinese UI out of the box (auto-detected from browser locale with a 1-click **`EN / 中文`** toggle in the sidebar footer).
- **Autonomous Captain Mode (4-Stage Pipeline)**: Hand one high-level objective to a Captain agent — or run a Single-Account Multi-Role Squad. MuseFamily automates **Plan → Parallel Dispatch → Autonomous Review → `0–100` Scoring &amp; Executive Synthesis** with 1-click Markdown / JSON export.
- **Round-2 Inbox-Zero Focus Queue**: When parallel agents return clarifying questions, native Muse option buttons, or Sentinel cloud-VM approval prompts, clear the entire queue inside one keyboard-driven modal (`Cmd/Ctrl + Enter` sends and advances).
- **Process-Level &amp; Fail-Closed Session Isolation**: Each account executes inside its own persistent Python sidecar subprocess (`sidecar/muse_worker.py`), dedicated Chrome profile synced via CDP `Emulation.setTimezoneOverride`, and normalized `socks5h://` routing that fails closed rather than leaking your host IP.

---

## Feature Tour (English Workbench)

### 1. Bilingual Multi-Agent Studio &amp; Instant 5-Agent Sandbox
Launch with 0 accounts and test-drive the full 5-agent Captain pipeline immediately, auto-detect an existing local browser `muse.ai` session in one click, or dispatch parallel `Broadcast`, `Shard ({{item}})`, `Least-Busy`, and `Captain` batches.

<p align="center">
  <img src="docs/images/workbench-captain-en.png" alt="MuseFamily English Workbench Studio and Multi-Agent Dispatch" width="100%" />
</p>

### 2. Autonomous Captain Mode (`Plan -> Execute -> Review -> Score`)
Inspect real per-agent engineering &amp; research deliverables side by side, ranked `0–100` with automated winner starring and a synthesized Executive Report ready for Markdown export or MCP retrieval.

<p align="center">
  <img src="docs/images/captain-report-en.png" alt="Captain Mode 4-Stage Pipeline, 0-100 Scoreboard, and Deliverables" width="100%" />
</p>

### 3. Round-2 Inbox-Zero Focus Queue
Handle follow-up questions, 1-click native Muse option pills, Sentinel cloud-computer approvals (`allow_once` / `allow_always` / `deny`), and AES-256-GCM encrypted Secure Input cards without tab-juggling.

<p align="center">
  <img src="docs/images/focus-queue-en.png" alt="Round-2 Inbox-Zero Focus Queue in English UI" width="100%" />
</p>

### 4. Squad Health, Standby Reserve Pool &amp; Isolated Session Routing
Monitor live weekly quota bars, exit network diagnostics, and session health at a glance. Automatic circuit breakers isolate paused sessions without stalling active batches — preserving **100% of completed outputs, media files, and transcripts** in local SQLite while allowing 1-click Standby Pool hot-swap.

<p align="center">
  <img src="docs/images/members-shield-en.png" alt="Agent Squad Health, Standby Pool, and Isolated Session Routing" width="100%" />
</p>

---

## Quick Start (`npx` or Git Clone)

### Prerequisites
- **Node.js `>= 22.17.0`** (uses built-in `node:sqlite`; zero `npm install` required)
- **Python `3.11+`** (`uv` used automatically if installed; seamlessly falls back to standard `python3 -m venv` + `pip`)
- **macOS, Linux, or Windows** (cross-platform `.venv` resolution &amp; Keychain / `0600` `.vault.key` encryption)

### Option A: 1-Command `npx` Launch (Recommended)
```bash
npx -y github:lida408/muse-family
```
Then open **`http://127.0.0.1:4321`** and click **`⚡ Live 5-Agent Sandbox Demo`** or **`🔍 Auto-Detect Local Browser Session`**.

### Option B: Local Source Clone &amp; Test Suite
```bash
git clone https://github.com/lida408/muse-family.git
cd muse-family

# Creates isolated .venv with muse-cli, curl-cffi, and pyyaml
npm run setup:python

# Run the zero-dependency native node:test suite
npm test

# Launch local workbench at http://127.0.0.1:4321
npm start
```

> **Optional Chrome Session Bridge**: Load `chrome-extension/` as an unpacked extension in `chrome://extensions` to push an active browser `muse.ai` session into your local vault in one click (~40 lines of auditable vanilla JS).

---

## Native Stdio MCP Server (`MuseFleet MCP`)

Drive a single Meta Muse agent or an entire Captain-led squad directly from **Claude Code**, **Claude Desktop**, **OpenAI Codex**, **Cursor**, or **Antigravity** over `stdio`.

You can copy the pre-filled snippet (with your local token) directly from **`Network & Settings -> Security & MCP`**, or use either configuration below:

### Zero-Clone `npx` MCP Config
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

### Local Clone MCP Config
```json
{
  "mcpServers": {
    "musefleet": {
      "command": "node",
      "args": ["/absolute/path/to/muse-family/server/mcp-server.mjs"],
      "env": {
        "MUSEHUB_URL": "http://127.0.0.1:4321"
      }
    }
  }
}
```
*(When running on the same machine from a local clone, `server/mcp-server.mjs` automatically reads your encrypted loopback token from `data/muse_hub.db` if `MUSEHUB_TOKEN` is omitted.)*

### 10 Composable MCP Tools
| Tool | Purpose |
| :--- | :--- |
| `muse_list_accounts` | List active &amp; standby squad health, quota %, bound routes, and exit regions |
| `muse_check_account` | Probe a specific agent's session health and exit network diagnostics |
| `muse_refresh_quotas` | Parallel refresh of live weekly plan quota and reset countdown across all agents |
| `muse_dispatch_task` | Dispatch a single task (or auto-pick least-busy agent), including media download support |
| `muse_dispatch_batch` | Run concurrent `broadcast`, `shard` (`{{item}}`), `least_busy`, or `captain` workflows |
| `muse_get_batch` / `muse_list_batches` | Retrieve Captain strategy, per-agent deliverables, `0–100` rankings, and local media paths |
| `muse_export_batch` | Export a structured Markdown Executive Report for any completed batch |
| `muse_list_approvals` / `muse_decide_approval` | Inspect and approve/deny (`allow_once`, `allow_always`, `deny`) Sentinel cloud-VM prompts |

---

## MuseFamily vs. Alternatives

| Capability | MuseFamily (`MuseFleet MCP`) | Cloud Multi-Account Wrappers | Single-Session CLI / Browser Tabs |
| :--- | :---: | :---: | :---: |
| **0-Account Instant 5-Agent Sandbox** | Built-in (`POST /api/demo/run`) | No | CLI-only or none |
| **1-Account Multi-Role Captain Squad** | `Architect · Builder · Reviewer` | No | Single linear thread |
| **Credential &amp; Session Custody** | **100% Local** (AES-256-GCM + Keychain) | Uploaded to 3rd-party servers | Local browser / disk |
| **Per-Agent Process &amp; Network Isolation** | Dedicated sidecar + Fail-Closed `socks5h://` | Shared remote egress pools | Manual profile juggling |
| **Autonomous Captain `0–100` Scoring** | Built-in 4-stage pipeline | No | No |
| **Round-2 Inbox-Zero Focus Queue** | Built-in modal + Sentinel VM approvals | No | Tab-switching fatigue |
| **Native Stdio MCP Server** | 10 tools (`musefleet-mcp`) | Proprietary web UI only | Skill file or none |
| **JS Supply-Chain Surface &amp; License** | **0 npm dependencies · MIT** | Closed source | Varies |

---

## Isolation &amp; Security Architecture

```mermaid
flowchart LR
    UI["Bilingual Web Studio / MCP Client<br/>(127.0.0.1 + Bearer Token)"] --> GW["Node.js 22+ Local Gateway<br/>(0 npm Dependencies · MIT)"]
    GW --> DEMO["0-Account Sandbox Engine<br/>(5-Agent Live SSE Pipeline)"]
    GW --> DB["SQLite + AES-256-GCM Vault<br/>(OS Keychain / 0600 Master Key)"]
    GW --> P1["Sidecar Process #1<br/>(Isolated Env + Session A)"]
    GW --> PN["Sidecar Process #N<br/>(Isolated Env + Session N)"]
    P1 --> PX1["Isolated Route #1 (socks5h://)<br/>Fail-Closed · Timezone Synced"]
    PN --> PXN["Isolated Route #N (socks5h://)<br/>Fail-Closed · Timezone Synced"]
    PX1 --> MUSE["Meta Muse Cloud VMs (muse.ai)"]
    PXN --> MUSE
```

### Project Structure
```text
muse-family/
├── bin/
│   └── muse-family.mjs    # 1-command npx CLI launcher (`start` & `mcp`)
├── server/
│   ├── index.mjs          # Zero-dep HTTP API, SSE bus, static asset server
│   ├── demo-runner.mjs    # 0-account 5-agent live Captain sandbox engine
│   ├── db.mjs             # Native node:sqlite persistence & migrations
│   ├── vault.mjs          # AES-256-GCM encryption + Keychain / 0600 keyfile
│   ├── dispatcher.mjs     # 1-account Multi-Role & N-account Captain dispatcher
│   ├── worker-pool.mjs    # Cross-platform per-account Python sidecar pool
│   ├── proxy.mjs          # Fail-closed socks5h:// normalizer & conflict guard
│   ├── chrome-login.mjs   # Per-agent Chrome launcher with CDP timezone sync
│   └── mcp-server.mjs     # Zero-dep stdio MCP server (`musefleet-mcp`)
├── sidecar/
│   └── muse_worker.py     # Persistent JSON-RPC worker + network diagnostics
├── web/                   # Bilingual (EN / 中文) vanilla ES-module studio UI
├── chrome-extension/      # Bilingual 1-click browser session bridge
├── server.json            # Official MCP Registry manifest (`io.github.lida408/muse-family`)
└── tests/                 # Zero-dep native node:test suite
```

---

## License &amp; Responsible Use

- **License**: Released under the permissive **[MIT License](LICENSE)** (`v1.1.0`) — free for personal, research, agency, and commercial workflows.
- **Disclaimer**: MuseFamily (`MuseFleet MCP`) is an independent, local-first multi-agent orchestration tool and MCP server, not affiliated with or endorsed by Meta Platforms, Inc. Users are responsible for complying with `muse.ai` Terms of Service and applicable laws.

---

<div align="center">
  <strong>If MuseFamily (`MuseFleet MCP`) levels up your Claude Code / Codex / Meta Muse workflow, please <a href="https://github.com/lida408/muse-family">★ Star the repo on GitHub</a>!</strong>
</div>
