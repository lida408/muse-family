#!/usr/bin/env node
/**
 * MuseFamily (MuseFleet MCP) Zero-Clone CLI Entrypoint (`npx -y github:lida408/muse-family`).
 *
 * Commands:
 *   muse-family [start] [--port 4321]   Bootstrap Python sidecar (.venv) if missing & launch Web Studio
 *   muse-family mcp                     Run JSON-RPC 2.0 stdio MCP server for Claude Code / Codex / Cursor
 *   muse-family setup [pkgs...]         Explicitly bootstrap/repair isolated Python .venv (`uv` or `python3 -m venv`)
 *   muse-family --help | --version
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_PYTHON_PACKAGES = [
  'muse-cli>=0.3.34,<0.5.0',
  'curl-cffi>=0.17',
  'pyyaml>=6.0',
];

function getVenvPythonPath(projectRoot = PROJECT_ROOT, platform = process.platform) {
  return platform === 'win32'
    ? path.join(projectRoot, '.venv', 'Scripts', 'python.exe')
    : path.join(projectRoot, '.venv', 'bin', 'python');
}

function getVenvPipPath(projectRoot = PROJECT_ROOT, platform = process.platform) {
  return platform === 'win32'
    ? path.join(projectRoot, '.venv', 'Scripts', 'pip.exe')
    : path.join(projectRoot, '.venv', 'bin', 'pip');
}

function commandWorks(cmd, args = ['--version']) {
  const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 8_000 });
  return !r.error && r.status === 0;
}

function venvHasRequiredModules(venvPython) {
  if (!fs.existsSync(venvPython)) return false;
  const r = spawnSync(venvPython, ['-c', 'import yaml, curl_cffi, muse_cli'], {
    stdio: 'ignore',
    timeout: 12_000,
  });
  return !r.error && r.status === 0;
}

export function ensurePythonVenv({
  projectRoot = PROJECT_ROOT,
  packages = DEFAULT_PYTHON_PACKAGES,
  strict = false,
  quiet = false,
} = {}) {
  const venvDir = path.join(projectRoot, '.venv');
  const venvPython = getVenvPythonPath(projectRoot);
  const venvPip = getVenvPipPath(projectRoot);

  if (venvHasRequiredModules(venvPython)) {
    return { ok: true, pythonBin: venvPython, reused: true };
  }

  const log = (msg) => {
    if (!quiet) console.error(`[MuseFamily] ${msg}`);
  };

  log('Bootstrapping isolated Python sidecar (.venv)...');

  // Strategy 1: uv (fast wheel cache when installed)
  if (commandWorks('uv', ['--version'])) {
    if (!fs.existsSync(venvPython)) {
      let mk = spawnSync('uv', ['venv', venvDir, '--python', '3.12'], {
        cwd: projectRoot,
        stdio: quiet ? 'ignore' : 'inherit',
      });
      if (mk.status !== 0) {
        mk = spawnSync('uv', ['venv', venvDir], {
          cwd: projectRoot,
          stdio: quiet ? 'ignore' : 'inherit',
        });
      }
    }
    if (fs.existsSync(venvPython)) {
      const inst = spawnSync('uv', ['pip', 'install', '--python', venvPython, ...packages], {
        cwd: projectRoot,
        stdio: quiet ? 'ignore' : 'inherit',
      });
      if (inst.status === 0 && venvHasRequiredModules(venvPython)) {
        return { ok: true, pythonBin: venvPython, tool: 'uv' };
      }
    }
  }

  // Strategy 2: Standard library `python3 -m venv` / `python -m venv` / `py -3 -m venv` fallback
  const hostCandidates =
    process.platform === 'win32'
      ? [
          ['python', ['-m', 'venv', venvDir]],
          ['py', ['-3', '-m', 'venv', venvDir]],
          ['python3', ['-m', 'venv', venvDir]],
        ]
      : [
          ['python3.12', ['-m', 'venv', venvDir]],
          ['python3', ['-m', 'venv', venvDir]],
          ['python', ['-m', 'venv', venvDir]],
        ];

  if (!fs.existsSync(venvPython)) {
    for (const [bin, venvArgs] of hostCandidates) {
      if (!commandWorks(bin, ['--version'])) continue;
      const mk = spawnSync(bin, venvArgs, {
        cwd: projectRoot,
        stdio: quiet ? 'ignore' : 'inherit',
      });
      if (mk.status === 0 && fs.existsSync(venvPython)) break;
    }
  }

  if (fs.existsSync(venvPython)) {
    const pipCmd = fs.existsSync(venvPip)
      ? [venvPip, ['install', ...packages]]
      : [venvPython, ['-m', 'pip', 'install', ...packages]];
    const inst = spawnSync(pipCmd[0], pipCmd[1], {
      cwd: projectRoot,
      stdio: quiet ? 'ignore' : 'inherit',
    });
    if (inst.status === 0 && venvHasRequiredModules(venvPython)) {
      return { ok: true, pythonBin: venvPython, tool: 'venv-pip' };
    }
  }

  const reason = 'Could not bootstrap .venv automatically (ensure Python 3.10+ with venv/pip or uv is installed).';
  if (strict) {
    throw new Error(reason);
  }
  log(`Warning: ${reason}`);
  log('Web Studio & 0-Account Live 5-Agent Sandbox Demo will still start normally.');
  return { ok: false, pythonBin: null, reason };
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
    return pkg.version || '1.1.0';
  } catch {
    return '1.1.0';
  }
}

export function parseCliArgs(argv = []) {
  const out = {
    command: 'start',
    port: null,
    help: false,
    version: false,
    skipSetup: false,
    extraArgs: [],
  };

  let idx = 0;
  if (argv[0] && !argv[0].startsWith('-')) {
    const sub = argv[0].trim().toLowerCase();
    if (sub === 'start' || sub === 'mcp' || sub === 'setup' || sub === 'help') {
      out.command = sub;
      idx = 1;
      if (sub === 'help') out.help = true;
    }
  }

  for (let i = idx; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      out.help = true;
    } else if (arg === '--version' || arg === '-v') {
      out.version = true;
    } else if (arg === '--no-python-setup') {
      out.skipSetup = true;
    } else if (arg === '--port' || arg === '-p') {
      const next = Number(argv[i + 1]);
      if (!Number.isInteger(next) || next < 1 || next > 65535) {
        throw new Error(`Invalid --port value: ${argv[i + 1] ?? '(missing)'}`);
      }
      out.port = next;
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const val = Number(arg.slice('--port='.length));
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid --port value: ${arg}`);
      }
      out.port = val;
    } else {
      out.extraArgs.push(arg);
    }
  }
  return out;
}

function printHelp() {
  const ver = readPackageVersion();
  console.log(`MuseFamily (MuseFleet MCP) v${ver} — Local-First Multi-Agent Studio for Meta Muse

Usage:
  muse-family [start] [--port 4321]   Bootstrap Python sidecar (.venv) & start local Web Studio
  muse-family mcp                     Start JSON-RPC 2.0 stdio MCP server (Claude Code / Codex / Cursor)
  muse-family setup                   Create/repair isolated Python .venv (uv or python3 -m venv fallback)
  muse-family --help                  Show this help message
  muse-family --version               Print version

Options:
  -p, --port <port>       Loopback HTTP port for Web Studio (default: MUSEHUB_PORT or 4321)
      --no-python-setup   Skip automatic Python .venv check on startup

Examples:
  npx -y github:lida408/muse-family
  npx -y github:lida408/muse-family start --port 4321
  npx -y github:lida408/muse-family mcp`);
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.version) {
    console.log(readPackageVersion());
    return;
  }
  if (parsed.help) {
    printHelp();
    return;
  }

  if (parsed.command === 'setup') {
    const pkgs = parsed.extraArgs.length > 0 ? parsed.extraArgs : DEFAULT_PYTHON_PACKAGES;
    ensurePythonVenv({ projectRoot: PROJECT_ROOT, packages: pkgs, strict: true });
    console.log('[MuseFamily] Python sidecar (.venv) is ready.');
    return;
  }

  if (parsed.command === 'mcp') {
    if (parsed.port && !process.env.MUSEHUB_URL) {
      process.env.MUSEHUB_URL = `http://127.0.0.1:${parsed.port}`;
    }
    // Never write banner text to stdout in MCP stdio mode!
    await import(pathToFileURL(path.join(PROJECT_ROOT, 'server', 'mcp-server.mjs')).href);
    return;
  }

  const port = parsed.port || Number(process.env.MUSEHUB_PORT || 4321);
  process.env.MUSEHUB_PORT = String(port);

  if (!parsed.skipSetup) {
    ensurePythonVenv({ projectRoot: PROJECT_ROOT, strict: false });
  }

  const { createMuseHubApp } = await import(pathToFileURL(path.join(PROJECT_ROOT, 'server', 'index.mjs')).href);
  const app = createMuseHubApp({ projectRoot: PROJECT_ROOT, port });

  app.server.listen(port, '127.0.0.1', () => {
    console.log(`\n  MuseFamily (缪缪世家) v${readPackageVersion()} · Local Multi-Agent Studio`);
    console.log(`  Web Studio : http://127.0.0.1:${port}`);
    console.log(`  Vault      : AES-256-GCM (${app.vault.keySource})`);
    console.log(`  Isolation  : Loopback 127.0.0.1 only · Zero telemetry · Zero npm deps\n`);
  });

  const onStop = () => {
    app.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);
}

const isMain = process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(`[MuseFamily] Error: ${err.message}`);
    process.exit(1);
  });
}
