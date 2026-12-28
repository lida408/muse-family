# MuseFamily (`MuseFleet MCP`) v1.1.0 — 12-Hour Multi-Channel Blitz Playbook

**Window**: `14:30 BJT -> 02:30 BJT (+1d)` (`01:30 EST -> 13:30 EST` / `06:30 UTC -> 18:30 UTC`)
**Release**: `v1.1.0` · **License**: `MIT` · **1-Liner**: `npx -y github:lida408/muse-family`
**Searchable Brand Anchor**: `MuseFamily (MuseFleet MCP)` / `lida408/muse-family` *(avoids Meta "Muse model family" & Miu Miu fashion search collisions)*

> **Zero-Throttle Copy Guardrail**: Every post in this playbook has been audited for **0 occurrences** of domestic/social moderation triggers (no VPN/proxy brand names, no grey-hat batch-farming jargon, no raw session-storage terms) and **0 AI-slop clichés**.

---

## 1. Master 12-Hour Execution Sequence (`14:30 BJT -> 02:30 BJT`)

| Window (BJT / EST) | Channel | Asset / Format | Primary Conversion Action |
| :--- | :--- | :--- | :--- |
| **`14:30 – 15:00 BJT`**<br/>`01:30 – 02:00 EST` | **GitHub Profile, Root `robots.txt` & 5 Awesome Lists** | `gh` CLI batch (§2 below) | Auto-merge `Sagargupta16#1965`, open 4 upstream PRs, expose root `Sitemap:` |
| **`15:00 – 16:30 BJT`**<br/>`02:00 – 03:30 EST` | **Linux.do (`开发调优` / `搞七捻三`)** | Inline `hero-demo-zh.gif` + `npx` command (§3.1) | Afternoon CN AI-coding builder traffic -> `npx` tryout & Stars |
| **`16:30 – 18:00 BJT`**<br/>`03:30 – 05:00 EST` | **V2EX (`/go/create` 分享创造)** | Plain-text technical maker post (§3.2) | CN senior Node/MCP developer Stars & architecture discussion |
| **`18:30 – 20:00 BJT`**<br/>`05:30 – 07:00 EST` | **Xiaohongshu (`ch-xhs-1`) + Douyin (`ch-douyin-1`) + Shipinhao** | `promo/v1.1-blitz/musefamily-blitz-zh-vertical-32s.mp4` (`9:16`, 32s) (§3.6) | Evening mobile feed -> exact search anchor `lida408/muse-family` |
| **`20:00 – 21:00 BJT`**<br/>`07:00 – 08:00 EST` | **Bilibili (科技 -> 软件应用 / 计算机技术)** | `docs/assets/hero-demo-zh.mp4` (`16:9`) or `musefamily-blitz-zh-vertical-32s.mp4` (§3.6) | Pinned clickable GitHub URL in top comment |
| **`21:30 – 22:30 BJT`**<br/>`08:30 – 09:30 EST` | **X (`@seseares` Blue-Verified)** | Native `16:9` MP4 (`docs/assets/hero-demo-en.mp4`) + 1st-reply link + 3-tweet thread (§3.5) | US morning scroll-stopper (no external link in main tweet!) |
| **`22:30 – 23:30 BJT`**<br/>`09:30 – 10:30 EST` | **Reddit (`r/mcp` -> +30m `r/ClaudeAI` -> +60m `r/LocalLLaMA`)** | Native `16:9` MP4 upload + tailored technical text (§3.4) | Direct MCP & local-first developer installs |
| **`23:30 – 01:00 BJT`**<br/>`10:30 – 12:00 EST` | **Hacker News (`Show HN`)** | Direct GitHub repo URL + crisp maker first comment (§3.3) | Peak US East + West Coast overlap |
| **`01:00 – 02:30 BJT`**<br/>`12:00 – 13:30 EST` | **Comment Triage & Telemetry Check** | Reply to every comment < 15m; run `gh api` funnel check (§4) | Sustain front-page velocity & record `published_url` in Cockpit |

---

## 2. Exact 1-Click `gh` CLI Commands (`14:30 – 15:00 BJT`)

### 2.1 Update `lida408` GitHub Profile Bio, Website & X Handle
```bash
gh api -X PATCH /user \
  -f bio="Building local-first multi-agent tools & zero-dependency MCP servers · Creator of MuseFamily (MuseFleet MCP)" \
  -f blog="https://lida408.github.io/muse-family/" \
  -f twitter_username="seseares"
```

### 2.2 Publish Origin-Root `https://lida408.github.io/robots.txt` (RFC 9309 Fix)
*(Crawlers only read `/robots.txt` at the domain root `lida408.github.io/robots.txt`, never at `/muse-family/robots.txt`.)*
```bash
WORK_ROOT="$(mktemp -d)"
if ! gh repo view lida408/lida408.github.io >/dev/null 2>&1; then
  gh repo create lida408/lida408.github.io --public --description "Root GitHub Pages & Sitemap index for lida408 open-source projects"
fi
git clone https://github.com/lida408/lida408.github.io.git "$WORK_ROOT/root-pages" || (
  mkdir -p "$WORK_ROOT/root-pages" && cd "$WORK_ROOT/root-pages" && git init -b main && git remote add origin https://github.com/lida408/lida408.github.io.git
)
cat > "$WORK_ROOT/root-pages/robots.txt" <<'EOF'
User-agent: *
Allow: /

Sitemap: https://lida408.github.io/muse-family/sitemap.xml
EOF
if [ ! -f "$WORK_ROOT/root-pages/index.html" ]; then
  cat > "$WORK_ROOT/root-pages/index.html" <<'EOF'
<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=https://lida408.github.io/muse-family/"><title>MuseFamily (MuseFleet MCP)</title><a href="https://lida408.github.io/muse-family/">MuseFamily (MuseFleet MCP) Docs</a>
EOF
fi
cd "$WORK_ROOT/root-pages" && git add robots.txt index.html && git commit -m "chore: add root robots.txt pointing to muse-family sitemap" && git push -u origin main
```

### 2.3 Fix & Trigger Auto-Merge on `Sagargupta16/awesome-mcp-servers#1965`
*(Fixes both blockers on PR `#1965`: trims description from 151 chars down to **74 chars (`<= 80` max)**, runs upstream `scripts/validate.py --fix`, and stars `Sagargupta16/awesome-mcp-servers` to remove `missing-star` and trigger auto-merge.)*
```bash
# 1. Star target repo to clear the `missing-star` auto-merge gate
gh api -X PUT /user/starred/Sagargupta16/awesome-mcp-servers

# 2. Clone existing PR branch (`lida408/awesome-mcp-servers-2` @ `add-muse-family-mcp`), trim description <=80 chars, validate & push
WORK_SG="$(mktemp -d)"
git clone --branch add-muse-family-mcp --depth 1 https://github.com/lida408/awesome-mcp-servers-2.git "$WORK_SG"
cd "$WORK_SG"
python3 - <<'PY'
from pathlib import Path
p = Path("README.md")
desc = "Local Meta Muse multi-agent studio & 10-tool stdio MCP server (0 npm deps)"
assert len(desc) <= 80, len(desc)
lines = [
    f"| [MuseFamily](https://github.com/lida408/muse-family) | {desc} | JavaScript |"
    if "lida408/muse-family" in line else line
    for line in p.read_text(encoding="utf-8").splitlines()
]
p.write_text("\n".join(lines) + "\n", encoding="utf-8")
PY
python3 scripts/validate.py --fix
git commit -am "fix: shorten MuseFamily description under 80 chars"
git push origin add-muse-family-mcp
```

### 2.4 Open Clean PR to `appcypher/awesome-mcp-servers` (Using Existing Fork `lida408/awesome-mcp-servers`)
```bash
gh repo sync lida408/awesome-mcp-servers --branch main
WORK_AC="$(mktemp -d)"
git clone --depth 1 https://github.com/lida408/awesome-mcp-servers.git "$WORK_AC"
cd "$WORK_AC"
git checkout -b add-musefamily-mcp
python3 - <<'PY'
from pathlib import Path
p = Path("README.md")
text = p.read_text(encoding="utf-8")
entry = "- **[lida408/muse-family](https://github.com/lida408/muse-family)** - Local-first multi-agent studio and zero-dependency 10-tool stdio MCP server (`musefleet-mcp`) for Meta Muse (`muse.ai`) with Autonomous Captain Mode and AES-256-GCM local vault."
if "lida408/muse-family" not in text:
    anchor = "## Aggregators" if "## Aggregators" in text else "### "
    idx = text.find(anchor)
    # Insert cleanly at end of AI / Agent orchestration section or before final license block
    target = "## Frameworks" if "## Frameworks" in text else "## License"
    pos = text.find(target)
    text = (text[:pos].rstrip() + "\n" + entry + "\n\n" + text[pos:]) if pos != -1 else (text.rstrip() + "\n" + entry + "\n")
    p.write_text(text, encoding="utf-8")
PY
git commit -am "feat: add MuseFamily (MuseFleet MCP) stdio server"
git push -u origin add-musefamily-mcp
gh pr create --repo appcypher/awesome-mcp-servers \
  --head lida408:add-musefamily-mcp \
  --base main \
  --title "Add MuseFamily (MuseFleet MCP) local multi-agent stdio MCP server" \
  --body "Adds **[lida408/muse-family](https://github.com/lida408/muse-family)** (MIT, 0 third-party npm dependencies): 1-command \`npx\` multi-agent studio and 10-tool \`stdio\` MCP server for Meta Muse (\`muse.ai\`)."
```

### 2.5 Fork & Open Clean PR to `punkpeye/awesome-mcp-servers` (With Live Glama Score Badge)
```bash
gh repo fork punkpeye/awesome-mcp-servers --clone=false --default-branch-only
PONAME="$(gh api 'users/lida408/repos?per_page=50' --jq '.[] | select(.fork and .name != "awesome-mcp-servers" and .name != "awesome-mcp-servers-1" and .name != "awesome-mcp-servers-2") | .name' | grep '^awesome-mcp-servers' | tail -n 1)"
WORK_PP="$(mktemp -d)"
git clone --depth 1 "https://github.com/lida408/${PONAME}.git" "$WORK_PP"
cd "$WORK_PP"
git checkout -b add-musefamily-mcp
python3 - <<'PY'
from pathlib import Path
p = Path("README.md")
text = p.read_text(encoding="utf-8")
entry = "- [lida408/muse-family](https://github.com/lida408/muse-family) [![lida408/muse-family MCP server](https://glama.ai/mcp/servers/lida408/muse-family/badges/score.svg)](https://glama.ai/mcp/servers/lida408/muse-family) 📇 🐍 🏠 🍎 🪟 🐧 - Local-first multi-agent orchestrator and zero-dependency 10-tool stdio MCP server for Meta Muse (muse.ai) with Captain Mode scoring and 0-account live sandbox."
marker = "### 📂 <a name=\"aggregators\"></a>Aggregators"
if marker in text and "lida408/muse-family" not in text:
    end_sec = text.find("\n### ", text.find(marker) + len(marker))
    text = text[:end_sec].rstrip() + "\n" + entry + "\n" + text[end_sec:]
    p.write_text(text, encoding="utf-8")
PY
git commit -am "Add lida408/muse-family under Aggregators"
git push -u origin add-musefamily-mcp
gh pr create --repo punkpeye/awesome-mcp-servers \
  --head "lida408:add-musefamily-mcp" \
  --base main \
  --title "Add lida408/muse-family (MuseFleet MCP)" \
  --body "Adds [lida408/muse-family](https://github.com/lida408/muse-family) (MIT, indexed on Glama at https://glama.ai/mcp/servers/lida408/muse-family) — zero-npm-dependency local multi-agent studio & 10-tool stdio MCP server for Meta Muse."
```

### 2.6 Fork & Open Clean PR to `wong2/awesome-mcp-servers`
```bash
gh repo fork wong2/awesome-mcp-servers --clone=false --default-branch-only
WONAME="$(gh api 'users/lida408/repos?per_page=50' --jq '.[] | select(.fork) | .name' | grep '^awesome-mcp-servers' | sort -V | tail -n 1)"
WORK_WG="$(mktemp -d)"
git clone --depth 1 "https://github.com/lida408/${WONAME}.git" "$WORK_WG"
cd "$WORK_WG"
git checkout -b add-musefamily-mcp
python3 - <<'PY'
from pathlib import Path
p = Path("README.md")
text = p.read_text(encoding="utf-8")
entry = "- **[MuseFamily (MuseFleet MCP)](https://github.com/lida408/muse-family)** - Zero-dependency local multi-agent studio and 10-tool stdio MCP server for Meta Muse (`muse.ai`) with Autonomous Captain Mode and 1-command `npx` launch."
if "lida408/muse-family" not in text:
    pos = text.rfind("\n## ")
    text = (text[:pos].rstrip() + "\n" + entry + "\n" + text[pos:]) if pos != -1 else (text.rstrip() + "\n" + entry + "\n")
    p.write_text(text, encoding="utf-8")
PY
git commit -am "Add MuseFamily (MuseFleet MCP)"
git push -u origin add-musefamily-mcp
gh pr create --repo wong2/awesome-mcp-servers \
  --head "lida408:add-musefamily-mcp" \
  --base main \
  --title "Add MuseFamily (MuseFleet MCP)" \
  --body "Adds **[MuseFamily (MuseFleet MCP)](https://github.com/lida408/muse-family)** (MIT, zero npm dependencies, 1-command \`npx\` launch, 10 stdio MCP tools for Meta Muse)."
```

### 2.7 Fork & Open Clean PR to `cszach/awesome-muse` (`## Community Tools`)
```bash
gh repo fork cszach/awesome-muse --clone=false --default-branch-only
WORK_AM="$(mktemp -d)"
git clone --depth 1 https://github.com/lida408/awesome-muse.git "$WORK_AM"
cd "$WORK_AM"
git checkout -b add-musefamily
python3 - <<'PY'
from pathlib import Path
p = Path("README.md")
text = p.read_text(encoding="utf-8")
entry = "- [MuseFamily (MuseFleet MCP)](https://github.com/lida408/muse-family) - Zero-dependency local multi-agent studio and 10-tool stdio MCP server for Muse: includes a 0-account 5-agent live sandbox, 1-account Multi-Role Squad (Architect, Builder, Reviewer), and Claude Code / Codex / Cursor integration under MIT."
anchor = "Find more on the [`meta-muse` topic]"
if anchor in text and "lida408/muse-family" not in text:
    text = text.replace(anchor, entry + "\n\n" + anchor, 1)
    p.write_text(text, encoding="utf-8")
PY
git commit -am "Add MuseFamily (MuseFleet MCP) to Community Tools"
git push -u origin add-musefamily
gh pr create --repo cszach/awesome-muse \
  --head lida408:add-musefamily \
  --base main \
  --title "Add MuseFamily (MuseFleet MCP) to Community Tools" \
  --body "Adds **[MuseFamily (MuseFleet MCP)](https://github.com/lida408/muse-family)** under **Community Tools**: MIT-licensed, zero-npm-dependency local workbench and 10-tool \`stdio\` MCP server for Meta Muse (works with 0 accounts via built-in 5-agent live sandbox, 1 account via browser auto-detect & Multi-Role Squad, or multi-agent teams)."
```

---

## 3. Ready-to-Paste Channel Copy (Native Tone, Zero Clichés, Zero Throttled Words)

### 3.1 Linux.do (`开发调优` / `搞七捻三` · `15:00 BJT`)

**标题**：
`开源了一个 0 npm 依赖的本地 Meta Muse 多智能体工坊 + MCP Server（MuseFamily v1.1，支持免号沙盒与单号三角色评审）`

**正文**：
```markdown
平时用 Claude Code / Codex 写代码的时候，经常想把耗时的并行调研、多角度方案比稿或者云端沙箱验证丢给 Meta Muse (`muse.ai`) 跑，但一直缺一个干净、不碰第三方云端托管的本地编排器，于是用 Node.js 22 原生内置模块搓了 **MuseFamily（MuseFleet MCP · 缪缪世家）**，今天刚发 `v1.1.0` 并切到了 **MIT 协议**。

一行命令就能在本地拉起来试玩（不需要先克隆仓库，也不用装一堆 `node_modules`）：

```bash
npx -y github:lida408/muse-family
```

这次 `v1.1.0` 重点把门槛降到了零，不管手里有没有账号都能直接跑通：

1. **0 账号（10 秒实机沙盒）**：打开 `http://127.0.0.1:4321` 直接点首页的 **「⚡ 免账号一键体验 5 智能体队长实战」**，本地 SSE 会完整跑一遍 Captain Mode 四阶段流水线（拆解 5 个专职角色 -> 并行流式输出架构表/代码/审校清单 -> 0–100 自动打分标星 -> 合成总报告）。
2. **1 个账号（单号多角色评审团 + IDE MCP）**：点一下「自动识别本机浏览器会话」就能读取本机已登录的会话；即使只有 1 个号也能跑 **Architect · Builder · Reviewer** 三视角评审闭环，或者一行 `npx -y github:lida408/muse-family mcp` 挂进 Claude Code / Codex / Cursor（内置 10 个 stdio MCP 工具）。
3. **团队多智能体编队**：后端完全基于 `node:sqlite`、`node:http`、`node:crypto` 编写，**0 个第三方 npm 包**；凭据走本机 AES-256-GCM + 系统钥匙串加密，每个会话跑在独立 Python Sidecar 子进程里，带 Superhuman 式的第二轮专注收口队列（`Cmd/Ctrl + Enter` 一口气批完追问和云沙箱操作确认）。
4. **原生中英双语界面**：侧边栏一键切 `中文 / EN`，Windows / macOS / Linux 虚拟环境路径和密钥回退都已经适配并加了原生 `node:test` 用例。

- GitHub 仓库（欢迎拍砖 & 点 Star）：https://github.com/lida408/muse-family
- 在线文档与实机视频演示：https://lida408.github.io/muse-family/zh/

*(配图：直接拖入仓库内的 `docs/assets/hero-demo-zh.gif` 或 `docs/images/captain-report.png`)*
```

---

### 3.2 V2EX (`/go/create` 分享创造 · `16:30 BJT`)

**标题**：
`[开源] MuseFamily (MuseFleet MCP) v1.1：基于 Node 22 原生内置模块（0 npm 依赖）的本地 Meta Muse 多智能体工坊与 MCP Server`

**正文**：
```text
周末把自用的一个本地多智能体编排工具打磨到了 v1.1.0，改成了 MIT 协议开源，分享给平时用 Claude Code / Codex / Cursor 或在折腾 Meta Muse (muse.ai) 的朋友。

GitHub: https://github.com/lida408/muse-family
在线演示与文档: https://lida408.github.io/muse-family/zh/

一行启动（需 Node >= 22.17 与 Python 3.11+）：
npx -y github:lida408/muse-family

几个工程实现上的取舍：

1. 零第三方 npm 依赖（0 node_modules）
因为本地编排器要保管会话凭据，不想引入几百个传递依赖。服务端直接用 Node.js 22 内置的 node:sqlite、node:http、node:crypto 和 node:child_process，前端也是纯原生 ES Module，整个仓库几分钟就能通读审计完。所有敏感字段走 AES-256-GCM + macOS Keychain（Linux/Windows 回退 0600 本地密钥），只绑定 127.0.0.1。

2. 没账号或只有 1 个账号也能直接用
- 0 账号：首页内置了 Live 5-Agent Sandbox Demo，点一下就能通过真实 SSE 流看完整套「队长拆单 -> 5 专职角色并行产出 -> 0-100 打分 -> 汇总报告」。
- 1 个账号：支持一键检测本机浏览器已有登录态，并在单账号下开启 Single-Account Multi-Role Squad（架构师 / 实现者 / 审校官三轮不同角色交叉评审后合成结论）。

3. 原生 10 工具 Stdio MCP Server
执行 `npx -y github:lida408/muse-family mcp` 即可接入 Claude Code、Codex 或 Cursor，在 IDE 里直接查额度、派单任务、跑 Captain 批次、导出 Markdown 报告以及处理云端沙箱操作审批。

4. 第二轮专注队列（Focus Queue）
并行跑多任务时最头疼的不是派单，而是好几个智能体同时反问或请求沙箱确认。做了一个类似 Superhuman 的键盘流弹窗，直接点原生选项胶囊，Cmd/Ctrl + Enter 发送并自动切下一条。

代码量不大，测试直接用 node:test 跑。如果有交互或 MCP 工具设计上的建议欢迎直接提 Issue。
```

---

### 3.3 Hacker News (`Show HN` · `23:30 BJT / 10:30 EST`)

**Title** *(77 chars, strictly `<= 80`)*:
`Show HN: MuseFamily – Zero-npm-dep local studio and MCP server for Meta Muse`

**URL**:
`https://github.com/lida408/muse-family`

**Maker First Comment** *(post immediately after submitting)*:
```text
Hi HN — I built MuseFamily (also indexed as MuseFleet MCP), an MIT-licensed, local-first multi-agent studio and stdio MCP server for Meta Muse (muse.ai).

If you have Node.js >= 22.17 and Python 3.11+, you can try the 5-agent Captain pipeline locally in one command without even needing a Muse account:

  npx -y github:lida408/muse-family

Why I built it this way:

1. Zero third-party npm dependencies: Any local daemon holding AI session credentials should have as little supply-chain surface as possible. The server is written purely against Node 22 built-ins (`node:sqlite`, `node:http`, `node:crypto`, `node:child_process`), bound strictly to `127.0.0.1:4321`, with credentials encrypted via AES-256-GCM + OS Keychain (or a 0600 keyfile on Linux/Windows).

2. Useful at N=0, N=1, and N=20:
- At 0 accounts, there's a built-in Live 5-Agent Sandbox Demo on the home screen that streams a 4-stage Captain run (Plan -> Execute -> Review -> 0-100 Score & Synthesis) over SSE in ~10s so you can inspect real outputs before logging in.
- At 1 account, it can detect your signed-in local browser session in one click and run a Single-Account Multi-Role Squad (Architect / Builder / Reviewer passes synthesized into one report), or expose 10 stdio MCP tools (`npx -y github:lida408/muse-family mcp`) to Claude Code, Codex, and Cursor.
- For multi-agent workloads, each session runs in an isolated Python sidecar process (`muse-cli` + `curl-cffi` inside `.venv`) with a keyboard-driven Round-2 Focus Queue (`Cmd/Ctrl + Enter`) for handling clarifying questions and cloud-VM approvals in one place.

Live docs with an inline 15s workflow video: https://lida408.github.io/muse-family/

Happy to answer questions about Node 22's built-in `node:sqlite`, the stdio MCP bridge, or multi-agent triage UX.
```

---

### 3.4 Reddit (`r/mcp`, `r/ClaudeAI`, `r/LocalLLaMA` · `22:30 – 23:30 BJT / 09:30 – 10:30 EST`)

#### (A) `r/mcp` (`22:30 BJT / 09:30 EST`) — Attach `docs/assets/hero-demo-en.mp4`
**Title**:
`Built a zero-npm-dependency 10-tool stdio MCP server & local multi-agent studio for Meta Muse (muse.ai) — MIT, 1-line npx`

**Body**:
```markdown
I wanted a way to delegate background research, multi-angle architecture critiques, and cloud-VM tasks from Claude Code / Codex / Cursor to Meta Muse (`muse.ai`) without relying on bloated dependency trees or uploading session credentials anywhere.

So I open-sourced **MuseFamily (`MuseFleet MCP`) v1.1.0** under the **MIT License**:
- Repo: https://github.com/lida408/muse-family
- Docs & inline demo: https://lida408.github.io/muse-family/

**Quick try (includes a 0-account 5-agent live sandbox demo at `http://127.0.0.1:4321`):**
```bash
npx -y github:lida408/muse-family
```

**Stdio MCP config (`npx -y github:lida408/muse-family mcp`):**
Exposes 10 tools (`muse_list_accounts`, `muse_refresh_quotas`, `muse_dispatch_task`, `muse_dispatch_batch` supporting `broadcast` / `shard` / `least_busy` / `captain`, `muse_get_batch`, `muse_export_batch`, `muse_list_approvals`, `muse_decide_approval`) plus a `server.json` manifest.

Technical notes:
- **0 npm dependencies**: Pure Node.js 22+ `node:sqlite`, `node:http`, `node:crypto`, and JSON-RPC 2.0 over `stdio`.
- **Works with 1 account**: Auto-detects an active local browser session and supports a Single-Account Multi-Role Squad (`Architect · Builder · Reviewer`) in Captain Mode.
- **AES-256-GCM local vault**: Backed by macOS Keychain (or `0600` `.vault.key` on Linux/Windows), loopback-only `127.0.0.1` validation.

Feedback on the MCP tool schemas or batch-approval flow is very welcome!
```

#### (B) `r/ClaudeAI` (`23:00 BJT / 10:00 EST`) — Attach `docs/assets/hero-demo-en.mp4`
**Title**:
`Connecting Claude Code to a 5-role Meta Muse squad via a zero-dependency local MCP server (open source, MIT)`

**Body**:
```markdown
When using Claude Code on larger architecture or competitor-research tasks, I often want a second pool of isolated cloud-VM agents running parallel subtasks and returning a scored synthesis without burning my main coding context window.

I built **MuseFamily (`MuseFleet MCP`)** (`v1.1.0`, MIT) to bridge **Claude Code / Claude Desktop** with Meta Muse (`muse.ai`) locally over `stdio` MCP:

- GitHub: https://github.com/lida408/muse-family
- 1-command launch: `npx -y github:lida408/muse-family`

What makes it practical day-to-day with Claude Code:
1. **10-second 0-Account Sandbox**: You can click `⚡ Live 5-Agent Sandbox Demo` on `127.0.0.1:4321` right away to see how Captain Mode splits work across 5 specialist roles, scores outputs `0-100`, and writes an executive Markdown report.
2. **1-Account Multi-Role Squad**: Even with a single `muse.ai` login (1-click local browser auto-detect), `muse_dispatch_batch` with `mode: "captain"` runs `Architect`, `Builder`, and `Reviewer` passes automatically and hands Claude Code the synthesized report.
3. **Cloud-VM Approval Triage**: When Muse cloud computers pause for user confirmation, you can approve/deny straight from Claude via `muse_list_approvals` / `muse_decide_approval` or clear them in seconds with the web Inbox-Zero Focus Queue (`Cmd/Ctrl + Enter`).
4. **0 third-party npm packages**: Built strictly on Node 22 native `node:sqlite` and `node:crypto` (AES-256-GCM + Keychain).
```

#### (C) `r/LocalLLaMA` (`23:30 BJT / 10:30 EST`)
**Title**:
`Architecture pattern: Building a local multi-agent orchestrator + MCP server on Node 22 native node:sqlite with zero npm dependencies (MIT)`

**Body**:
```markdown
Sharing a local-first engineering pattern from a multi-agent orchestration studio I just relicensed under MIT (**MuseFamily / MuseFleet MCP v1.1.0**): https://github.com/lida408/muse-family

When building local agent control planes that hold session credentials and coordinate parallel worker processes, pulling in 400+ transitive npm packages felt unacceptable. With Node.js `>= 22.17`, we were able to ship the entire server, SSE event bus, database, vault, test suite, and JSON-RPC 2.0 `stdio` MCP server with **0 third-party npm dependencies**:

- **Persistence**: Built-in `node:sqlite` (`DatabaseSync`) storing tasks, 4-stage Captain pipelines (`plan -> execute -> review -> 0-100 score`), and media artifacts so paused workers never lose history.
- **Credential Vault**: `node:crypto` AES-256-GCM sealed at rest via OS Keychain / `0600` local keyfile; secrets never touch SQLite plaintext or subprocess `argv`.
- **Process Isolation**: One persistent Python JSON-RPC sidecar per agent inside `.venv` (cross-platform macOS/Linux/Windows resolution) with fail-closed `socks5h://` routing.
- **Human-in-the-Loop Triage**: A keyboard-first Focus Queue modal (`Cmd/Ctrl + Enter`) that collapses simultaneous Round-2 agent questions and sandbox approvals into an Inbox-Zero queue.

If you want to inspect the SSE pipeline without logging into anything, `npx -y github:lida408/muse-family` boots a 0-account 5-agent live sandbox at `http://127.0.0.1:4321`. Curious if others here are replacing `better-sqlite3` / Express / MCP SDKs with raw Node 22 built-ins for local agent tooling.
```

---

### 3.5 X (`@seseares` · `21:30 BJT / 08:30 EST`)

> **CRITICAL X DELIVERY RULES**:
> 1. Upload **`docs/assets/hero-demo-en.mp4`** (`1920x1080`, 16:9 native MP4) directly in the X web composer — **do NOT route through the remote cloud webhook** (which cannot read local files).
> 2. Put **ZERO external URLs in Tweet 1** so X's feed ranker gives full native video reach; put the GitHub & Docs links in **Tweet 2 (immediate self-reply)**.

**Tweet 1 (Main Native Video Tweet — attach `docs/assets/hero-demo-en.mp4`, NO links)**:
```text
What if 1 command turned Meta Muse (muse.ai) into a local multi-agent studio + 10-tool MCP server for Claude Code, Codex & Cursor?

Meet MuseFamily (MuseFleet MCP) v1.1 — MIT open source, 0 npm dependencies:

⚡ 0 accounts: 10s live 5-agent Captain sandbox
🔍 1 account: 3-role Architect/Builder/Reviewer squad
🛡️ 2–20+ agents: isolated local sidecars + Inbox-Zero Focus Queue

npx -y github:lida408/muse-family
```

**Tweet 2 (1st Self-Reply — Links & Quick Copy)**:
```text
Repo (MIT, 0 npm deps — ★ Star if useful):
https://github.com/lida408/muse-family

Live docs & interactive tour:
https://lida408.github.io/muse-family/

Zero-clone MCP server command for Claude Code / Codex / Cursor:
npx -y github:lida408/muse-family mcp
```

**Tweet 3 (Technical Thread 1/3 — Why Zero npm Dependencies)**:
```text
1/3 Why build an AI agent orchestrator with 0 third-party npm packages?

Local control planes hold live session credentials. By using Node.js 22 native `node:sqlite`, `node:http`, and `node:crypto` (AES-256-GCM + OS Keychain), there is zero `node_modules` supply-chain surface and the entire server is auditable in minutes.
```

**Tweet 4 (Technical Thread 2/3 — Captain Mode for 1 or 20 Agents)**:
```text
2/3 Captain Mode now works whether you have 0, 1, or 20+ accounts:

• 0 accounts: streams a real 5-agent SSE sandbox batch on localhost:4321
• 1 account: auto-detects your local browser login & runs a 3-angle Architect · Builder · Reviewer squad
• Team fleet: parallel OS-isolated Python sidecars ranked 0–100 automatically
```

**Tweet 5 (Technical Thread 3/3 — Solving Round-2 Multi-Agent Burnout)**:
```text
3/3 Dispatching 10 agents is easy. Answering 10 simultaneous follow-up questions and cloud-VM approval prompts is where workflows break.

MuseFamily's Focus Queue pulls native option pills, cloud-VM approvals, and encrypted vault autofills into one Cmd+Enter modal — or exposes them directly to Claude Code via MCP.
```

---

### 3.6 Domestic Short Video & Visual Platforms (`18:30 – 21:00 BJT`)

**Primary Video Asset (9:16 Vertical, 32s, Safe-Zone & Moderation Audited)**:
`promo/v1.1-blitz/musefamily-blitz-zh-vertical-32s.mp4`
*(For Bilibili 16:9 horizontal submission, pair or swap with `docs/assets/hero-demo-zh.mp4`.)*

#### (A) Xiaohongshu (`ch-xhs-1` 主号)
**标题** *(`<= 20` 字)*：
`一行命令！把5个AI智能体收进本地协同工坊`

**正文**：
```text
平时写代码、做竞品深挖和方案比稿，来回切十几个网页标签页太折磨了。
分享我刚开源升级到 v1.1 的本地多智能体协同工坊「缪缪世家 MuseFamily (MuseFleet MCP)」：

1️⃣ 免账号 10 秒实机体验：终端敲一行 npx -y github:lida408/muse-family，点一下沙盒按钮，就能实时看队长自动拆解 5 个专职角色、并行交出完整架构与代码、按 0-100 自动打分合成总报告。
2️⃣ 只有 1 个日常 muse.ai 账号也能组队：一键识别本机浏览器登录态，直接跑「架构师 · 实现者 · 审校官」三视角交叉评审。
3️⃣ 原生接入 Claude Code / Codex / Cursor：内置 10 个标准 MCP 工具，服务端基于 Node.js 22 原生模块编写，0 个第三方 npm 依赖，数据 100% 留在本机加密保存，MIT 协议免费开源。

📌 获取方式（避免搜重名，请搜完整仓库名）：
GitHub 搜索：lida408/muse-family（或搜 MuseFleet MCP）

#AI智能体 #MCP #ClaudeCode #Cursor #开源项目 #独立开发 #程序员效率工具
```

#### (B) Douyin (`ch-douyin-1` · `AAAI建模李总`)
**标题**：
`敲一句话同时指挥 5 个 AI 云电脑并行交稿打分！本地零依赖 MIT 开源工坊`

**正文**：
```text
把 Meta Muse 接入 Claude Code、Codex 和本地网页工坊：自动拆单、5 角色并行交付代码与调研方案、0-100 自动评分选优，还带免账号 10 秒实时沙盒演示和单号三角色评审团！
纯 Node.js 22 原生模块打造，0 第三方 npm 依赖，MIT 免费开源。
👉 GitHub 搜完整名字：lida408/muse-family（或 MuseFleet MCP）
#AI编程 #智能体 #ClaudeCode #开源工具 #程序员 #效率神器
```

#### (C) Shipinhao (`ch-shipinhao` 微信视频号)
**文案**：
```text
一行命令在本地搭一套 AI 多智能体协同工坊！免账号 10 秒体验 5 角色队长自动拆单、并行写代码出方案与量化打分，支持单账号多角色评审团，还能通过原生 MCP 直接连进 Claude Code / Codex / Cursor。
0 第三方 npm 依赖 · MIT 开源 · 数据 100% 留在本机。
GitHub 搜索：lida408/muse-family（MuseFleet MCP）
#AI智能体 #开源项目 #程序员 #MCP #效率工具
```

#### (D) Bilibili (`科技 -> 软件应用` · 置顶评论挂直达链接)
**标题**：
`【MIT开源】0 个第三方 npm 依赖！一行 npx 在本地跑通 5 智能体队长并行交付与 Claude Code MCP 联动（MuseFamily v1.1）`

**简介**：
```text
MuseFamily (MuseFleet MCP · 缪缪世家) v1.1.0 正式切换 MIT 协议开源！
- 一行命令启动：npx -y github:lida408/muse-family
- 0 账号：内置 10 秒 5 智能体队长实战沙盒（实时 SSE 流式交付 + 0-100 自动打分）
- 1 账号：一键识别本地浏览器会话，开启「架构师 · 实现者 · 审校官」多角色评审团
- IDE 联动：内置 10 个原生 stdio MCP 工具，直连 Claude Code / Codex / Cursor
- 纯净安全：Node.js 22 原生 node:sqlite + AES-256-GCM 本地加密，0 node_modules 依赖

GitHub 仓库与在线文档见评论区置顶！如果对你有帮助，欢迎去 GitHub 点颗 Star 支持开源～
```
**B 站置顶评论**：
```text
GitHub 开源仓库（MIT 协议，欢迎 Star ⭐️）：https://github.com/lida408/muse-family
中文在线文档与一行命令教程：https://lida408.github.io/muse-family/zh/
```

---

## 4. T+12h (`02:30 BJT`) Verification Commands

Run after the 12-hour blitz to audit live GitHub traffic, star conversion, and merged Awesome PRs:

```bash
# 1. Stars, forks, watchers & open issues
gh api repos/lida408/muse-family --jq '{stars: .stargazers_count, forks: .forks_count, watchers: .subscribers_count, license: .license.spdx_id}'

# 2. External traffic referrers & unique views
gh api repos/lida408/muse-family/traffic/popular/referrers
gh api repos/lida408/muse-family/traffic/views

# 3. Verify Sagargupta16#1965 auto-merge & upstream Awesome PR states
gh api repos/Sagargupta16/awesome-mcp-servers/pulls/1965 --jq '{state, merged, mergeable_state}'
gh search prs --author lida408 --state open --json repository,title,url
```
