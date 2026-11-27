import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

// Windows briefly locks a just-written file (antivirus, indexer), so a rename can fail with these for a moment.
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 320, 640];
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function renameRetrying(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (!TRANSIENT.has(code) || attempt >= RETRY_DELAYS_MS.length) throw e;
      pause(RETRY_DELAYS_MS[attempt]!);
    }
  }
}

// Write to a temp file, then rename: an interrupted write never leaves half a file behind.
export function writeAtomic(file: string, text: string, options: { mode?: number; sync?: boolean } = {}): void {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temp, 'w', options.mode);
  try { fs.writeFileSync(fd, text, 'utf8'); if (options.sync !== false) fs.fsyncSync(fd); } catch (e) { fs.closeSync(fd); fs.rmSync(temp, { force: true }); throw e; }
  fs.closeSync(fd);
  try { renameRetrying(temp, file); } catch (e) { fs.rmSync(temp, { force: true }); throw e; }
}
