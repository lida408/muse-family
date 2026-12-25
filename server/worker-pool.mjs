/**
 * Strictly isolated per-account Python sidecar worker pool.
 *
 * Isolation guarantee:
 * - Each account runs inside its OWN OS child process (`sidecar/muse_worker.py`)
 *   spawned with immutable sanitized environment variables (`buildIsolatedWorkerEnv`).
 * - Two accounts NEVER share a Python process, TLS session, DNS cache, proxy handle,
 *   or Noise gateway socket.
 * - Changing an account's proxy immediately tears down its worker so the new process
 *   is spawned with the updated immutable proxy route (fail-closed).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { buildIsolatedWorkerEnv } from './vault.mjs';

class IsolatedWorker {
  constructor({ key, pythonBin, workerScript, proxyUrl, proxyFingerprint }) {
    this.key = key;
    this.proxyUrl = proxyUrl || null;
    this.proxyFingerprint = proxyFingerprint;
    this.pythonBin = pythonBin;
    this.workerScript = workerScript;
    this.proc = null;
    this.pending = new Map();
    this.queue = Promise.resolve();
    this.lastUsed = Date.now();
    this.busy = false;
    this.closed = false;
  }

  start() {
    if (this.proc && !this.proc.killed) return;
    if (!fs.existsSync(this.pythonBin)) {
      throw new Error(`Python 虚拟环境未初始化 (${this.pythonBin})，请先运行 npm run setup:python`);
    }
    const env = buildIsolatedWorkerEnv(this.proxyUrl);
    this.proc = spawn(this.pythonBin, [this.workerScript], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.closed = false;

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg);
        return;
      }
      if (msg.type === 'response') {
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          const err = new Error(msg.error?.message || 'Worker error');
          err.code = msg.error?.code || 'WORKER_ERROR';
          entry.reject(err);
        }
      }
    });

    let stderrBuf = '';
    this.proc.stderr.on('data', (chunk) => {
      stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-2000);
    });

    this.proc.on('exit', (code, signal) => {
      this.closed = true;
      this.proc = null;
      const reason = stderrBuf.trim() || `worker exited (code=${code}, signal=${signal})`;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        const err = new Error(reason);
        err.code = 'WORKER_EXITED';
        entry.reject(err);
        this.pending.delete(id);
      }
    });
  }

  /**
   * Serialize calls inside a single account's worker so Noise frame ordering and
   * per-account chat dispatch never collide. Different accounts run in parallel.
   */
  call(method, params = {}, { timeoutMs = 120_000, onProgress = null } = {}) {
    const run = async () => {
      this.busy = true;
      this.lastUsed = Date.now();
      try {
        this.start();
        const id = crypto.randomBytes(8).toString('hex');
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pending.delete(id);
            // Kill wedged worker so next call gets a clean state
            this.kill();
            const err = new Error(`操作 ${method} 超时 (${Math.round(timeoutMs / 1000)}s)`);
            err.code = 'TIMEOUT';
            reject(err);
          }, timeoutMs);

          this.pending.set(id, { resolve, reject, timer, onProgress });
          const payload = JSON.stringify({ id, method, params }) + '\n';
          this.proc.stdin.write(payload, 'utf8');
        });
      } finally {
        this.busy = false;
        this.lastUsed = Date.now();
      }
    };

    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  kill() {
    this.closed = true;
    if (this.proc) {
      try {
        this.proc.stdin.end();
      } catch {
        // ignore
      }
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }
}

export class WorkerPool {
  constructor(projectRoot, { maxWorkers = 25, idleTtlMs = 15 * 60_000 } = {}) {
    this.projectRoot = projectRoot;
    this.pythonBin = path.join(projectRoot, '.venv', 'bin', 'python');
    this.workerScript = path.join(projectRoot, 'sidecar', 'muse_worker.py');
    this.maxWorkers = maxWorkers;
    this.idleTtlMs = idleTtlMs;
    this.workers = new Map();

    this.reaper = setInterval(() => this._reapIdle(), 60_000);
    this.reaper.unref();
  }

  _proxyFp(proxyUrl) {
    return proxyUrl ? crypto.createHash('sha256').update(proxyUrl).digest('hex').slice(0, 16) : 'direct';
  }

  _getAccountWorker(accountRuntime) {
    const fp = this._proxyFp(accountRuntime.proxy_url);
    const existing = this.workers.get(accountRuntime.id);
    if (existing && !existing.closed && existing.proxyFingerprint === fp) {
      return existing;
    }
    if (existing) {
      existing.kill();
      this.workers.delete(accountRuntime.id);
    }

    // Evict least-recently-used idle worker if at cap
    if (this.workers.size >= this.maxWorkers) {
      let oldestKey = null;
      let oldestTs = Infinity;
      for (const [k, w] of this.workers.entries()) {
        if (!w.busy && w.lastUsed < oldestTs) {
          oldestTs = w.lastUsed;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        this.workers.get(oldestKey)?.kill();
        this.workers.delete(oldestKey);
      }
    }

    const worker = new IsolatedWorker({
      key: accountRuntime.id,
      pythonBin: this.pythonBin,
      workerScript: this.workerScript,
      proxyUrl: accountRuntime.proxy_url,
      proxyFingerprint: fp,
    });
    this.workers.set(accountRuntime.id, worker);
    return worker;
  }

  async callAccount(accountRuntime, method, params = {}, opts = {}) {
    const worker = this._getAccountWorker(accountRuntime);
    return worker.call(method, params, opts);
  }

  /**
   * Ephemeral isolated worker to test a proxy URL without touching any account worker.
   */
  async testProxy(proxyUrl) {
    const worker = new IsolatedWorker({
      key: `probe_${Date.now()}`,
      pythonBin: this.pythonBin,
      workerScript: this.workerScript,
      proxyUrl,
      proxyFingerprint: this._proxyFp(proxyUrl),
    });
    try {
      return await worker.call('proxy.check', {}, { timeoutMs: 25_000 });
    } finally {
      worker.kill();
    }
  }

  dropAccount(accountId) {
    const w = this.workers.get(accountId);
    if (w) {
      w.kill();
      this.workers.delete(accountId);
    }
  }

  isAccountBusy(accountId) {
    const w = this.workers.get(accountId);
    return Boolean(w && !w.closed && w.busy);
  }

  stats() {
    let busy = 0;
    const active = [];
    for (const [id, w] of this.workers.entries()) {
      if (w.closed) continue;
      if (w.busy) busy += 1;
      active.push({ account_id: id, pid: w.proc?.pid || null, busy: w.busy, proxy_mode: w.proxyUrl ? 'custom' : 'direct' });
    }
    return { total_workers: active.length, busy_workers: busy, max_workers: this.maxWorkers, workers: active };
  }

  _reapIdle() {
    const now = Date.now();
    for (const [id, w] of this.workers.entries()) {
      if (!w.busy && now - w.lastUsed > this.idleTtlMs) {
        w.kill();
        this.workers.delete(id);
      }
    }
  }

  shutdown() {
    clearInterval(this.reaper);
    for (const w of this.workers.values()) {
      w.kill();
    }
    this.workers.clear();
  }
}
