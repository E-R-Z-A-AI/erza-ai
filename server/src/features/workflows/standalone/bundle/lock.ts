import path from 'node:path';
import { lockHolder, releaseLockFile, takeLockFile } from '../../../../shared/process-lock.ts';

const lockFile = (stateDir: string) => path.join(stateDir, 'lock');

// One writer per state folder; a lock left by a dead process, or by this pid before a container restart, is taken over.
export function takeLock(stateDir: string, pid = process.pid): void {
  const result = takeLockFile(lockFile(stateDir), pid);
  if (result.taken === false) throw new Error(`Another runner (process ${result.holder}) already uses this state folder.`);
}

export const releaseLock = (stateDir: string, pid = process.pid): void => releaseLockFile(lockFile(stateDir), pid);

export const runnerHolds = (stateDir: string): boolean => lockHolder(lockFile(stateDir)) !== null;

// docker stop sends SIGTERM, which skips exit handlers, so the lock is released here or the restarted runner finds it.
export function holdLock(stateDir: string): void {
  takeLock(stateDir);
  process.on('exit', () => releaseLock(stateDir));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { releaseLock(stateDir); process.exit(0); });
}
