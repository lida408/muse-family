/**
 * Local-first encrypted credential vault (AES-256-GCM).
 * Master key is stored in macOS Keychain when available, with automatic
 * fallback to a chmod-0600 local keyfile inside data/.
 * Zero plaintext cookies or proxy passwords are ever persisted to SQLite.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const KEYCHAIN_SERVICE = 'com.local.musehub.vault';
const KEYCHAIN_ACCOUNT = 'master-key-v1';
const ENVELOPE_PREFIX = 'v1:';

export class Vault {
  constructor(dataDir, { useKeychain = process.platform === 'darwin' } = {}) {
    this.dataDir = dataDir;
    this.useKeychain = useKeychain;
    this.keyFilePath = path.join(dataDir, '.vault.key');
    this.keySource = 'uninitialized';
    this.masterKey = null;
  }

  init() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.dataDir, 0o700);
    } catch {
      // ignore on volumes where chmod may be restricted
    }

    if (process.env.MUSEHUB_MASTER_KEY) {
      const buf = Buffer.from(process.env.MUSEHUB_MASTER_KEY.trim(), 'hex');
      if (buf.length !== 32) {
        throw new Error('MUSEHUB_MASTER_KEY must be a 64-char hex string (32 bytes)');
      }
      this.masterKey = buf;
      this.keySource = 'env';
      return this;
    }

    // Prefer macOS Keychain when enabled
    if (this.useKeychain) {
      const existing = this._readKeychain();
      if (existing) {
        this.masterKey = existing;
        this.keySource = 'macos-keychain';
        return this;
      }
    }

    // Check existing local 0600 keyfile before creating a brand-new key
    if (fs.existsSync(this.keyFilePath)) {
      const hex = fs.readFileSync(this.keyFilePath, 'utf8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length !== 32) {
        throw new Error(`Corrupted vault keyfile at ${this.keyFilePath}`);
      }
      this.masterKey = buf;
      this.keySource = 'keyfile-0600';
      return this;
    }

    // Safety guard: if an existing SQLite database is already present in dataDir, NEVER generate a brand-new key
    // and overwrite Keychain (which would permanently orphan existing encrypted cookies/proxies/prefills).
    const existingDbPath = path.join(this.dataDir, 'muse_hub.db');
    if (fs.existsSync(existingDbPath) && fs.statSync(existingDbPath).size > 0) {
      throw new Error(
        `检测到已有加密数据库 (${existingDbPath})，但无法从 ${this.useKeychain ? 'macOS Keychain 或 ' : ''}${this.keyFilePath} 读取原主密钥。已中止启动以防覆盖旧密钥导致数据不可解密，请检查 Keychain 解锁状态或恢复密钥文件。`
      );
    }

    // Generate a fresh 256-bit master key (first-time initialization only)
    const freshKey = crypto.randomBytes(32);
    if (this.useKeychain && this._writeKeychain(freshKey)) {
      this.masterKey = freshKey;
      this.keySource = 'macos-keychain';
      return this;
    }

    // Fallback to chmod 0600 local keyfile (exclusive create prevents concurrent init races)
    try {
      const fd = fs.openSync(this.keyFilePath, 'wx', 0o600);
      try {
        fs.writeSync(fd, freshKey.toString('hex') + '\n');
        try {
          fs.fchmodSync(fd, 0o600);
        } catch {
          // ignore if filesystem does not support POSIX chmod
        }
      } finally {
        fs.closeSync(fd);
      }
      this.masterKey = freshKey;
      this.keySource = 'keyfile-0600';
      return this;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        const hex = fs.readFileSync(this.keyFilePath, 'utf8').trim();
        const buf = Buffer.from(hex, 'hex');
        if (buf.length !== 32) {
          throw new Error(`Corrupted vault keyfile at ${this.keyFilePath}`);
        }
        this.masterKey = buf;
        this.keySource = 'keyfile-0600';
        return this;
      }
      throw err;
    }
  }

  _readKeychain() {
    try {
      const out = execFileSync(
        'security',
        ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }
      ).trim();
      const buf = Buffer.from(out, 'hex');
      return buf.length === 32 ? buf : null;
    } catch {
      return null;
    }
  }

  _writeKeychain(keyBuf) {
    try {
      execFileSync(
        'security',
        [
          'add-generic-password',
          '-U',
          '-s', KEYCHAIN_SERVICE,
          '-a', KEYCHAIN_ACCOUNT,
          '-w', keyBuf.toString('hex'),
          '-l', 'MuseHub Local Vault Master Key',
        ],
        { stdio: ['ignore', 'ignore', 'ignore'], timeout: 4000 }
      );
      return true;
    } catch {
      return false;
    }
  }

  encrypt(plaintext) {
    if (plaintext === null || plaintext === undefined || plaintext === '') return null;
    if (!this.masterKey) this.init();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
  }

  decrypt(envelope) {
    if (!envelope) return null;
    if (!this.masterKey) this.init();
    if (typeof envelope !== 'string' || !envelope.startsWith(ENVELOPE_PREFIX)) {
      throw new Error('Invalid encrypted vault envelope');
    }
    const parts = envelope.slice(ENVELOPE_PREFIX.length).split(':');
    if (parts.length !== 3) throw new Error('Malformed encrypted vault envelope');
    const [ivB64, tagB64, ctB64] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.masterKey,
      Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const pt = Buffer.concat([
      decipher.update(Buffer.from(ctB64, 'base64')),
      decipher.final(),
    ]);
    return pt.toString('utf8');
  }
}

export function generateToken(prefix = 'mh_') {
  return prefix + crypto.randomBytes(24).toString('hex');
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Create a clean environment for isolated per-account child processes.
 * Never inherits host proxy variables or secret tokens so accounts cannot
 * accidentally cross-pollinate or silently fall back to host proxy settings.
 */
export function buildIsolatedWorkerEnv(proxyUrl = null) {
  const base = {
    PATH: process.env.PATH || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || process.env.USERPROFILE || '/tmp',
    ...(process.platform === 'win32'
      ? {
          SYSTEMROOT: process.env.SYSTEMROOT || 'C:\\Windows',
          USERPROFILE: process.env.USERPROFILE || '',
          APPDATA: process.env.APPDATA || '',
          LOCALAPPDATA: process.env.LOCALAPPDATA || '',
          TEMP: process.env.TEMP || process.env.TMP || '',
          TMP: process.env.TMP || process.env.TEMP || '',
        }
      : {}),
    LANG: 'en_US.UTF-8',
    LC_ALL: 'en_US.UTF-8',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUNBUFFERED: '1',
    // Explicitly clear proxy vars unless this account has an assigned proxy
    HTTP_PROXY: '',
    HTTPS_PROXY: '',
    ALL_PROXY: '',
    http_proxy: '',
    https_proxy: '',
    all_proxy: '',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    MUSEHUB_PROXY_MODE: proxyUrl ? 'custom' : 'direct',
  };

  if (proxyUrl) {
    base.HTTP_PROXY = proxyUrl;
    base.HTTPS_PROXY = proxyUrl;
    base.ALL_PROXY = proxyUrl;
    base.http_proxy = proxyUrl;
    base.https_proxy = proxyUrl;
    base.all_proxy = proxyUrl;
    base.MUSEHUB_PROXY_URL = proxyUrl;
  }

  return base;
}
