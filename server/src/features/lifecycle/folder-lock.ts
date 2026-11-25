import path from 'node:path';
import { releaseLockFile, takeLockFile } from '../../shared/process-lock.ts';

const LOCK = '.lock';

// One ERZA per data folder: two would each rewrite the same JSON files and lose the other's writes.
// Returns a note when a lock left by a process that is gone was taken over, else null; throws when another one runs.
export function takeFolderLock(dataDir: string, pid = process.pid): string | null {
  const result = takeLockFile(path.join(dataDir, LOCK), pid);
  if (result.taken === false) {
    throw new Error(`another ERZA (process ${result.holder}) already uses the data folder ${dataDir}. Stop it first (npm run erza -- stop), or give this one its own ACC_DATA_DIR.`);
  }
  if (result.taken === 'fresh') return null;
  return `Took over the data folder lock left by process ${result.from ?? 'unknown'}, which is no longer running.`;
}

export function releaseFolderLock(dataDir: string, pid = process.pid): void {
  releaseLockFile(path.join(dataDir, LOCK), pid);
}
