/**
 * Isolated Clash / Mihomo Multi-Port Router Manager for MuseHub.
 *
 * Reuses the user's installed Clash Verge Mihomo binary (`/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo`)
 * in a completely separate, read-only-source process bound strictly to 127.0.0.1:17901+.
 * Never modifies or interrupts the user's running Clash Verge application or daily traffic.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

export function findMihomoBinary() {
  const candidates = [
    process.env.MUSEHUB_MIHOMO_PATH,
    '/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo',
    '/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo-alpha',
    '/opt/homebrew/bin/mihomo',
    '/usr/local/bin/mihomo',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function waitForTcpPort(port, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.createConnection({ host: '127.0.0.1', port });
      sock.once('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Mihomo 端口 127.0.0.1:${port} 在 ${timeoutMs / 1000}s 内未能就绪`));
        } else {
          setTimeout(attempt, 200);
        }
      });
    };
    attempt();
  });
}

export class ClashRouter {
  constructor({ projectRoot, dataDir, events }) {
    this.projectRoot = projectRoot;
    this.pythonBin = path.join(projectRoot, '.venv', 'bin', 'python');
    this.helperScript = path.join(projectRoot, 'sidecar', 'clash_profiles.py');
    this.runtimeDir = path.join(dataDir, 'mihomo-runtime');
    this.configPath = path.join(this.runtimeDir, 'config.yaml');
    this.events = events;

    this.proc = null;
    this.mappings = [];
    this.meta = {
      profile_uids: [],
      base_port: 17901,
      started_at: null,
      last_error: null,
    };
  }

  _runHelper(command, stdinPayload = null) {
    const out = execFileSync(this.pythonBin, [this.helperScript, command], {
      input: stdinPayload ? JSON.stringify(stdinPayload) : undefined,
      encoding: 'utf8',
      timeout: 15_000,
    });
    const parsed = JSON.parse(out.trim());
    if (!parsed.ok) throw new Error(parsed.error || 'Clash helper error');
    return parsed.result;
  }

  listProfiles() {
    return this._runHelper('list-profiles');
  }

  status() {
    const binary = findMihomoBinary();
    const running = Boolean(this.proc && this.proc.exitCode === null);
    return {
      available: Boolean(binary),
      binary,
      running,
      pid: running ? this.proc.pid : null,
      count: running ? this.mappings.length : 0,
      mappings: running ? this.mappings : [],
      ...this.meta,
    };
  }

  async start({
    profileUids = [],
    nodeNames = [],
    maxNodes = 0,
    basePort = 17901,
  } = {}) {
    const binary = findMihomoBinary();
    if (!binary) {
      throw new Error('未检测到 Clash Verge / Mihomo 内核二进制');
    }
    this.stop();

    fs.mkdirSync(this.runtimeDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.runtimeDir, 0o700);
    } catch {
      // ignore if volume restricts chmod
    }

    // Never bind interface-name (e.g. en0): obey host PF firewall and route cleanly via default utun.
    const built = this._runHelper('build-config', {
      profile_uids: profileUids,
      node_names: nodeNames,
      max_nodes: maxNodes,
      base_port: basePort,
      out_path: this.configPath,
    });

    let stderrTail = '';
    const proc = spawn(binary, ['-d', this.runtimeDir, '-f', this.configPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    this.mappings = built.mappings;
    this.meta = {
      profile_uids: profileUids,
      base_port: built.base_port,
      started_at: new Date().toISOString(),
      last_error: null,
    };

    const collectLog = (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1500);
    };
    proc.stdout.on('data', collectLog);
    proc.stderr.on('data', collectLog);
    proc.on('exit', (code, signal) => {
      if (this.proc === proc) {
        this.proc = null;
        if (code && code !== 0) {
          this.meta.last_error = stderrTail.trim() || `verge-mihomo exited (code=${code}, signal=${signal})`;
        }
        this.events?.emit('clash.updated', this.status());
      }
    });

    try {
      const firstPort = built.mappings[0]?.port;
      if (firstPort) {
        await waitForTcpPort(firstPort, 7000);
      }
    } catch (err) {
      const detail = stderrTail.trim() ? `${err.message} | ${stderrTail.trim().slice(-240)}` : err.message;
      this.stop();
      this.meta.last_error = detail;
      throw new Error(detail);
    }

    this.events?.emit('clash.updated', this.status());
    return this.status();
  }

  stop() {
    if (this.proc) {
      const p = this.proc;
      this.proc = null;
      try {
        p.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.mappings = [];
    this.events?.emit('clash.updated', this.status());
    return { stopped: true };
  }
}
