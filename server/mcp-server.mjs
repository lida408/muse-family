#!/usr/bin/env node
/**
 * Standard JSON-RPC 2.0 stdio MCP Server for MuseHub (zero npm dependencies).
 * Connects any MCP host (Antigravity, Claude, Codex, Cursor) to your local
 * MuseHub server (127.0.0.1:4321) so external workflows can inspect accounts,
 * dispatch tasks across 10-50 isolated Muse accounts, and retrieve results.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Vault } from './vault.mjs';
import { Store } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveLoopbackBaseUrl(rawUrl) {
  const cleaned = String(rawUrl || 'http://127.0.0.1:4321').trim().replace(/\/$/, '');
  const u = new URL(cleaned);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`MUSEHUB_URL must use http/https (got ${u.protocol})`);
  }
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost' && u.hostname !== '::1' && u.hostname !== '[::1]') {
    throw new Error(`Security guardrail: MUSEHUB_URL must point to loopback (127.0.0.1 / localhost), got ${u.hostname}`);
  }
  return cleaned;
}

const BASE_URL = resolveLoopbackBaseUrl(process.env.MUSEHUB_URL);

function resolveToken() {
  if (process.env.MUSEHUB_TOKEN) return process.env.MUSEHUB_TOKEN.trim();
  try {
    const dataDir = path.join(PROJECT_ROOT, 'data');
    if (!fs.existsSync(path.join(dataDir, 'muse_hub.db'))) return '';
    const vault = new Vault(dataDir).init();
    const store = new Store(dataDir, vault);
    const tok = store.getApiToken();
    store.close();
    return tok;
  } catch {
    return '';
  }
}

const API_TOKEN = resolveToken();

async function api(method, endpoint, body = null, timeoutMs = 600_000) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    throw new Error(parsed.error || `HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return parsed;
}

const TOOLS = [
  {
    name: 'muse_list_accounts',
    description: 'List all isolated Muse accounts, their online status, bound proxy, exit IP, and any same-IP conflict warnings.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'muse_check_account',
    description: 'Verify a Muse account proxy exit IP and Meta Muse session health.',
    inputSchema: {
      type: 'object',
      properties: { account_id: { type: 'string', description: 'Account ID (e.g. acc_...)' } },
      required: ['account_id'],
    },
  },
  {
    name: 'muse_refresh_quotas',
    description: 'Fast parallel refresh of real Meta Muse plan, used/remaining percentage, and reset schedule across all logged-in accounts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'muse_dispatch_task',
    description: 'Send a single task prompt to a specific Muse account (or auto-pick the least busy / highest-quota healthy account) and optionally wait for the reply and downloaded files.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The instruction or prompt to execute on Muse.' },
        account_id: { type: 'string', description: 'Optional specific account ID. Omit to auto-pick least_busy.' },
        title: { type: 'string', description: 'Optional task title.' },
        use_isolated_thread: { type: 'boolean', description: 'Create a fresh side chat so main chat stays clean (default true).' },
        expect_media: { type: 'boolean', description: 'Set true for video/image generation so worker waits up to 240s after start reply for final rendered media.' },
        wait: { type: 'boolean', description: 'Wait for completion and return the reply (default true).' },
        wait_seconds: { type: 'number', description: 'Timeout in seconds (default 240, or 480 when expect_media is true).' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'muse_dispatch_batch',
    description: 'Dispatch tasks concurrently across multiple isolated Muse accounts in broadcast, shard ({{item}}), least_busy, or captain mode (one Captain account autonomously plans/names, delegates, auto-reviews, ranks & synthesizes). Supports batch video/image generation with expect_media.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Batch title.' },
        mode: { type: 'string', enum: ['broadcast', 'shard', 'least_busy', 'captain'], description: 'broadcast = same prompt to all selected accounts; shard = distribute items across accounts; captain = one Captain coordinates naming/delegation/review/synthesis.' },
        prompt_template: { type: 'string', description: 'Prompt text or overall goal; supports {{item}} and {{index}} placeholders in shard mode.' },
        items: { type: 'array', items: { type: 'string' }, description: 'List of task items for shard mode.' },
        account_ids: { type: 'array', items: { type: 'string' }, description: 'Optional subset of account IDs (squad members in captain mode). Omit to use all enabled healthy accounts.' },
        captain_account_id: { type: 'string', description: 'Optional Captain account ID in captain mode (defaults to first online primary active account).' },
        captain_max_rounds: { type: 'number', description: 'Max autonomous review/followup rounds by Captain (0-2, default 1).' },
        captain_confirm_plan: { type: 'boolean', description: 'Pause after Captain planning for user approval before dispatching squad (default false).' },
        use_isolated_thread: { type: 'boolean', description: 'Use fresh side chats per task (default true).' },
        expect_media: { type: 'boolean', description: 'Set true for batch video/image creation to wait for final rendered media files and download them locally.' },
        wait: { type: 'boolean', description: 'Wait for all tasks in the batch to finish (default false).' },
        wait_seconds: { type: 'number', description: 'Per-task wait timeout in seconds (default 240, or 480 for expect_media).' },
        dry_run: { type: 'boolean', description: 'Preview assignment plan without executing.' },
      },
      required: ['mode', 'prompt_template'],
    },
  },
  {
    name: 'muse_get_batch',
    description: 'Get full status, per-account replies, errors, and downloaded media paths for a batch.',
    inputSchema: {
      type: 'object',
      properties: { batch_id: { type: 'string' } },
      required: ['batch_id'],
    },
  },
  {
    name: 'muse_list_batches',
    description: 'List recent dispatched batches and their completion summary.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'muse_export_batch',
    description: 'Export a batch report as structured Markdown.',
    inputSchema: {
      type: 'object',
      properties: { batch_id: { type: 'string' } },
      required: ['batch_id'],
    },
  },
  {
    name: 'muse_list_approvals',
    description: 'Inspect pending Sentinel manual approval requests across all online Muse accounts (or a specific account_id if provided).',
    inputSchema: {
      type: 'object',
      properties: { account_id: { type: 'string', description: 'Optional specific account ID. Omit to scan all online accounts.' } },
    },
  },
  {
    name: 'muse_decide_approval',
    description: 'Submit an explicit user decision (allow_once, allow_always, or deny) for a pending Sentinel approval request on a Muse cloud VM.',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: { type: 'string', description: 'Account ID.' },
        approval_id: { type: 'string', description: 'Approval ID returned by muse_list_approvals.' },
        decision: { type: 'string', enum: ['allow_once', 'allow_always', 'deny'], description: 'User decision.' },
      },
      required: ['account_id', 'approval_id', 'decision'],
    },
  },
];

async function callTool(name, args = {}) {
  switch (name) {
    case 'muse_list_accounts':
      return api('GET', '/api/accounts');
    case 'muse_check_account':
      return api('POST', `/api/accounts/${encodeURIComponent(args.account_id)}/check`);
    case 'muse_refresh_quotas':
      return api('POST', '/api/accounts/refresh-quotas');
    case 'muse_dispatch_task':
      return api('POST', '/api/batches', {
        title: args.title || 'MCP Task',
        mode: args.account_id ? 'broadcast' : 'least_busy',
        prompt_template: args.prompt,
        ...(args.account_id ? { account_ids: [args.account_id] } : {}),
        use_isolated_thread: args.use_isolated_thread !== false,
        expect_media: Boolean(args.expect_media),
        wait: args.wait !== false,
        wait_seconds: args.wait_seconds || (args.expect_media ? 480 : 240),
      });
    case 'muse_dispatch_batch':
      return api('POST', '/api/batches', {
        title: args.title || '',
        mode: args.mode || 'broadcast',
        prompt_template: args.prompt_template || '',
        items: args.items || [],
        ...(Array.isArray(args.account_ids) && args.account_ids.length > 0 ? { account_ids: args.account_ids } : {}),
        captain_account_id: args.captain_account_id || null,
        captain_max_rounds: args.captain_max_rounds ?? 1,
        captain_confirm_plan: Boolean(args.captain_confirm_plan),
        use_isolated_thread: args.use_isolated_thread !== false,
        expect_media: Boolean(args.expect_media),
        wait: Boolean(args.wait),
        wait_seconds: args.wait_seconds || (args.expect_media ? 480 : 240),
        dry_run: Boolean(args.dry_run),
      });
    case 'muse_get_batch':
      return api('GET', `/api/batches/${encodeURIComponent(args.batch_id)}`);
    case 'muse_list_batches':
      return api('GET', '/api/batches');
    case 'muse_export_batch': {
      const res = await fetch(`${BASE_URL}/api/batches/${encodeURIComponent(args.batch_id)}/export?format=md`, {
        headers: { Authorization: `Bearer ${API_TOKEN}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { markdown: await res.text() };
    }
    case 'muse_list_approvals':
      return args.account_id
        ? api('GET', `/api/accounts/${encodeURIComponent(args.account_id)}/approvals`)
        : api('GET', '/api/approvals');
    case 'muse_decide_approval':
      return api(
        'POST',
        `/api/accounts/${encodeURIComponent(args.account_id)}/approvals/${encodeURIComponent(args.approval_id)}/decide`,
        {
          decision: args.decision,
          ...(args.allow_always_scope ? { allow_always_scope: args.allow_always_scope } : {}),
          ...(args.message_revision ? { message_revision: args.message_revision } : {}),
        }
      );
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (id === undefined || id === null) return; // Notification, no response required

  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'musehub-mcp', version: '1.0.1' },
        },
      });
    }
    if (method === 'ping') {
      return send({ jsonrpc: '2.0', id, result: {} });
    }
    if (method === 'tools/list') {
      return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }
    if (method === 'tools/call') {
      const data = await callTool(params?.name, params?.arguments || {});
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
        },
      });
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: `Error: ${err.message}` }],
      },
    });
  }
});
