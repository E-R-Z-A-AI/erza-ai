import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};

// Windows reuses process ids, so a lock is held only while its process is still a node process.
const isNode = (pid: number): boolean => {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
    return r.status !== 0 || /^"node\.exe"/im.test(r.stdout ?? '');
  }
  try { return /node/i.test(fs.readFileSync(`/proc/${pid}/comm`, 'utf8')); } catch { return true; }
};

// Accepts the JSON record and the bare pid older runners wrote.
const pidIn = (file: string): number | null => {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    if (typeof v === 'number') return v;
    const pid = (v as { pid?: unknown } | null)?.pid;
    return typeof pid === 'number' ? pid : null;
  } catch { return null; }
};

// A container restart hands the new process the old pid, so the caller's own pid never counts as another holder.
export function lockHolder(file: string, pid = process.pid): number | null {
  const held = pidIn(file);
  return held !== null && held !== pid && alive(held) && isNode(held) ? held : null;
}

export type LockResult = { taken: 'fresh' } | { taken: 'over'; from: number | null } | { taken: false; holder: number };

export function takeLockFile(file: string, pid = process.pid): LockResult {
  const mine = JSON.stringify({ pid, startedAt: new Date().toISOString() });
  try {
    fs.writeFileSync(file, mine, { flag: 'wx' });
    return { taken: 'fresh' };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const holder = lockHolder(file, pid);
  if (holder !== null) return { taken: false, holder };
  const from = pidIn(file);
  // Moving the dead lock aside is atomic, so of two starters only one wins; the other retries and finds a live holder.
  const aside = `${file}.stale.${pid}`;
  try { fs.renameSync(file, aside); fs.rmSync(aside, { force: true }); } catch { /* another starter moved it first */ }
  try {
    fs.writeFileSync(file, mine, { flag: 'wx' });
    return { taken: 'over', from };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const other = lockHolder(file, pid);
    return { taken: false, holder: other ?? 0 };
  }
}

export function releaseLockFile(file: string, pid = process.pid): void {
  try { if (pidIn(file) === pid) fs.unlinkSync(file); } catch { /* already gone */ }
}
