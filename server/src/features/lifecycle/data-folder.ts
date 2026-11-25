import fs from 'node:fs';
import path from 'node:path';

// Raised when a format change needs a migration; an older ERZA refuses data it cannot read rather than misread it.
export const DATA_FORMAT = 1;
const MARKER = 'data-version.json';

export class StartupError extends Error {}

const reason = (error: unknown) => (error as NodeJS.ErrnoException).code ?? (error as Error).message;

export function readDataFormat(dataDir: string): number | null {
  try {
    const value = (JSON.parse(fs.readFileSync(path.join(dataDir, MARKER), 'utf8')) as { format?: unknown }).format;
    return typeof value === 'number' && Number.isInteger(value) ? value : null;
  } catch { return null; }
}

export function writable(dir: string): string | null {
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try { fs.writeFileSync(probe, ''); fs.rmSync(probe); return null; } catch (error) { return reason(error); }
}

// Creates the folder, proves it writable and stamps its format; every failure is one sentence a person can act on.
export function prepareDataFolder(dataDir: string): void {
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch (error) {
    throw new StartupError(`The data folder ${dataDir} cannot be created (${reason(error)}). Set ACC_DATA_DIR to a folder you can write.`);
  }
  const denied = writable(dataDir);
  if (denied) throw new StartupError(`The data folder ${dataDir} is not writable (${denied}). Fix its permissions or set ACC_DATA_DIR to another folder.`);
  const format = readDataFormat(dataDir);
  if (format !== null && format > DATA_FORMAT) throw new StartupError(`The data folder ${dataDir} was written by a newer ERZA (data format ${format}; this one reads up to ${DATA_FORMAT}). Update ERZA (git pull, then npm run setup) or restore a backup.`);
  if (format !== DATA_FORMAT) fs.writeFileSync(path.join(dataDir, MARKER), JSON.stringify({ format: DATA_FORMAT, writtenAt: new Date().toISOString() }, null, 2));
}
