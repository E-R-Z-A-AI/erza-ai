import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../../shared/config.ts';
import { fetchVerified, sha256File } from './download.ts';

export type SpeechFileConfig = Pick<Config, 'speechDir' | 'speechBinUrl' | 'speechBinSha256' | 'speechBinBytes' | 'speechBinEntry' | 'speechModelUrl' | 'speechModelSha256' | 'speechModelBytes' | 'speechModelFile' | 'speechIdleMs' | 'speechRetries'>;
export type Extract = (archive: string, into: string) => void;

interface Marker { exeSha256: string; modelBytes: number }

// The system tar (bsdtar) reads zip and refuses paths that climb out of the folder.
export function systemExtract(archive: string, into: string): void {
  const r = spawnSync('tar', ['-xf', archive, '-C', into], { windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`The program could not be unpacked: ${(r.stderr || r.error?.message || '').trim()}`);
}

export class SpeechFiles {
  private readonly c: SpeechFileConfig;
  private readonly get: typeof fetch;
  private readonly extract: Extract;

  constructor(c: SpeechFileConfig, get: typeof fetch, extract: Extract = systemExtract) { this.c = c; this.get = get; this.extract = extract; }

  get totalBytes(): number { return this.c.speechBinBytes + this.c.speechModelBytes; }
  get exe(): string { return path.join(this.c.speechDir, 'bin', this.c.speechBinEntry); }
  get model(): string { return path.join(this.c.speechDir, this.c.speechModelFile); }
  private get marker(): string { return path.join(this.c.speechDir, 'installed.json'); }

  // The program is hashed on every call, so a swapped file is never started.
  async installed(): Promise<boolean> {
    try {
      const m = JSON.parse(fs.readFileSync(this.marker, 'utf8')) as Marker;
      return m.modelBytes === fs.statSync(this.model).size && m.exeSha256 === await sha256File(this.exe);
    } catch { return false; }
  }

  async install(onBytes: (done: number) => void): Promise<void> {
    const { speechDir: dir } = this.c;
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, 'program.zip');
    const plan = { fetch: this.get, idleMs: this.c.speechIdleMs, retries: this.c.speechRetries };
    await fetchVerified({ ...plan, url: this.c.speechBinUrl, sha256: this.c.speechBinSha256, dest: zip, onBytes });
    const stage = path.join(dir, 'bin.tmp');
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    try { this.extract(zip, stage); } catch (e) { fs.rmSync(stage, { recursive: true, force: true }); throw e; }
    fs.rmSync(path.join(dir, 'bin'), { recursive: true, force: true });
    fs.renameSync(stage, path.join(dir, 'bin'));
    fs.rmSync(zip, { force: true });
    if (!fs.existsSync(this.exe)) throw new Error('The download holds no speech-to-text program.');
    const base = this.c.speechBinBytes;
    await fetchVerified({ ...plan, url: this.c.speechModelUrl, sha256: this.c.speechModelSha256, dest: this.model, onBytes: (n) => onBytes(base + n) });
    fs.writeFileSync(this.marker, JSON.stringify({ exeSha256: await sha256File(this.exe), modelBytes: fs.statSync(this.model).size } satisfies Marker));
  }
}
