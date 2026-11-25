import fs from 'node:fs';
import path from 'node:path';
import type { MemoryUse } from '../../../../contracts/api.ts';
import { writeAtomic } from '../../shared/store.ts';

const FILE = 'usage.json';

export function readUsage(dir: string): Record<string, MemoryUse> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')) as Record<string, MemoryUse>;
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

// Never blocks the session being started: a failed write only loses a count.
export function recordUse(dir: string, ids: string[], now = new Date()): void {
  if (!ids.length) return;
  try {
    const all = readUsage(dir);
    for (const id of ids) all[id] = { count: (all[id]?.count ?? 0) + 1, last: now.toISOString() };
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, FILE), JSON.stringify(all));
  } catch { /* usage is a convenience */ }
}
