import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';
import { isRecord, type Store } from './store.ts';

// Base64 in and out on the pipes: the key is never on a command line or in an environment variable.
export type DpapiRun = (op: 'protect' | 'unprotect', base64: string) => Promise<string>;

// learn.microsoft.com/dotnet/api/system.security.cryptography.protecteddata: CurrentUser scope, Windows only.
const script = (op: 'Protect' | 'Unprotect') => [
  "$ErrorActionPreference = 'Stop'",
  'try { Add-Type -AssemblyName System.Security } catch {}',
  '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  '$s = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
  `[Console]::Out.Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::${op}($b, $null, $s)))`,
].join('; ');

export function pwshDpapi(config: Config): DpapiRun {
  return (op, base64) => new Promise((resolve, reject) => {
    const child = spawn(config.pwsh, ['-NoProfile', '-NonInteractive', '-Command', script(op === 'protect' ? 'Protect' : 'Unprotect')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    const timer = setTimeout(() => child.kill(), config.providerKeyTimeoutMs);
    child.stdout.setEncoding('utf8').on('data', (c: string) => { out += c; });
    child.stderr.resume();
    // What pwsh prints on failure is never passed on: it could echo its input.
    child.on('error', () => { clearTimeout(timer); reject(new Error('Windows data protection could not be started.')); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error(`Windows data protection failed (exit ${code ?? 'killed'}).`));
    });
    child.stdin.end(base64);
  });
}

const SEALED = 'p1:';

interface Sealed { cipher: string; keyId: string }

// Off Windows: AES-256-GCM under a key scrypt derives from the passphrase, a fresh salt and IV per value.
export function passphraseRun(passphrase: string): DpapiRun {
  return async (op, base64) => {
    if (op === 'protect') {
      const salt = randomBytes(16);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv);
      const sealed = Buffer.concat([cipher.update(Buffer.from(base64, 'base64')), cipher.final()]);
      return SEALED + Buffer.concat([salt, iv, cipher.getAuthTag(), sealed]).toString('base64');
    }
    if (!base64.startsWith(SEALED)) throw new Error('This key was not sealed with a passphrase.');
    const raw = Buffer.from(base64.slice(SEALED.length), 'base64');
    const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, raw.subarray(0, 16), 32), raw.subarray(16, 28));
    decipher.setAuthTag(raw.subarray(28, 44));
    try { return Buffer.concat([decipher.update(raw.subarray(44)), decipher.final()]).toString('base64'); } catch { throw new Error('The passphrase does not open this key; ACC_VAULT_PASSPHRASE may have changed.'); }
  };
}

const sealer = (config: Config, platform: string): DpapiRun | null =>
  platform === 'win32' ? pwshDpapi(config) : config.vaultPassphrase ? passphraseRun(config.vaultPassphrase) : null;

// Keys kept on this PC: encrypted for the current Windows user, or under ACC_VAULT_PASSPHRASE elsewhere. Plaintext lives only in memory, for a call.
export class KeyVault {
  private readonly config: Config;
  private readonly store: Store;
  private readonly run: DpapiRun | null;
  private readonly plain = new Map<string, { value: string; at: number }>();
  private probe: Promise<boolean> | null = null;
  private readonly file: string;
  private readonly platform: string;

  // run: replaces the platform's sealer (tests); left out, Windows data protection or the passphrase decides.
  constructor(config: Config, store: Store, run?: DpapiRun, platform: string = process.platform, file = 'api-provider-keys.json') {
    this.config = config;
    this.store = store;
    this.run = run && (platform === 'win32' || config.vaultPassphrase) ? run : sealer(config, platform);
    this.file = file;
    this.platform = platform;
  }

  available(): Promise<boolean> {
    const run = this.run;
    if (!run) return Promise.resolve(false);
    this.probe ??= run('protect', Buffer.from('probe').toString('base64')).then(() => true, () => false);
    return this.probe;
  }

  private seal(op: 'protect' | 'unprotect', base64: string): Promise<string> {
    if (!this.run) return Promise.reject(new Error('Storing a key needs Windows data protection, or ACC_VAULT_PASSPHRASE elsewhere.'));
    return this.run(op, base64);
  }

  // Names the sealer that wrote a value, so a later change of sealer is visible beside the ciphertext.
  get keyId(): string { return this.run === null ? 'none' : this.platform === 'win32' ? 'dpapi-current-user' : 'passphrase-scrypt'; }

  has(id: string): boolean { return id in this.read(); }

  keyIdOf(id: string): string | undefined { return this.read()[id]?.keyId; }

  async put(id: string, key: string): Promise<void> {
    if (!(await this.available())) throw new Error('Storing a key needs Windows data protection, or ACC_VAULT_PASSPHRASE elsewhere.');
    const cipher = await this.seal('protect', Buffer.from(key, 'utf8').toString('base64'));
    this.write({ ...this.read(), [id]: { cipher, keyId: this.keyId } });
    this.plain.set(id, { value: key, at: Date.now() });
  }

  async get(id: string): Promise<string | undefined> {
    const held = this.plain.get(id);
    if (held && Date.now() - held.at < this.config.providerKeyCacheMs) return held.value;
    const cipher = this.read()[id]?.cipher;
    if (!cipher) return undefined;
    const value = Buffer.from(await this.seal('unprotect', cipher), 'base64').toString('utf8');
    this.plain.set(id, { value, at: Date.now() });
    return value;
  }

  remove(id: string): void {
    this.plain.delete(id);
    const { [id]: _, ...rest } = this.read();
    this.write(rest);
  }

  // A bare string is a value written before key ids were kept.
  private read(): Record<string, Sealed> {
    const keys = this.store.readJsonOrAside<{ keys?: Record<string, unknown> }>(this.file, {}, (v) => isRecord(v) && (v.keys === undefined || isRecord(v.keys))).keys ?? {};
    return Object.fromEntries(Object.entries(keys).flatMap(([id, v]): [string, Sealed][] => {
      if (typeof v === 'string') return [[id, { cipher: v, keyId: 'unrecorded' }]];
      const o = v as Partial<Sealed> | null;
      return o && typeof o.cipher === 'string' && typeof o.keyId === 'string' ? [[id, { cipher: o.cipher, keyId: o.keyId }]] : [];
    }));
  }

  private write(keys: Record<string, Sealed>): void {
    this.store.writeJson(this.file, { keys });
    try { fs.chmodSync(path.join(this.store.dir, this.file), 0o600); } catch { /* best effort */ }
  }
}
