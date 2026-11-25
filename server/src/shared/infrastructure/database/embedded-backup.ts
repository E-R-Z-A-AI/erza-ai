import fs from 'node:fs';
import path from 'node:path';
import { openPglite } from './pglite.ts';

export const STRUCTURED_DIR = 'structured';
// What a backup holds in place of the live folder, and what the first open after a restore loads.
export const STRUCTURED_DUMP = 'structured.tar.gz';

// The embedded database of a data folder ERZA is not running on; null when there is none yet.
export async function dumpStopped(dataDir: string): Promise<Uint8Array | null> {
  const dir = path.join(dataDir, STRUCTURED_DIR);
  if (!fs.existsSync(dir)) return null;
  const db = await openPglite(dir);
  try { return new Uint8Array(await (await db.dump()).arrayBuffer()); } finally { await db.close(); }
}

// A restored backup leaves its dump beside an empty folder; it becomes the database on first open, then goes.
export function pendingRestore(dataDir: string): { file: string; blob: Blob } | null {
  const file = path.join(dataDir, STRUCTURED_DUMP);
  const dir = path.join(dataDir, STRUCTURED_DIR);
  if (!fs.existsSync(file) || (fs.existsSync(dir) && fs.readdirSync(dir).length)) return null;
  return { file, blob: new Blob([fs.readFileSync(file)]) };
}
