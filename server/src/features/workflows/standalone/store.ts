import fs from 'node:fs';
import path from 'node:path';
import type { Interrupt } from '../engine/port.ts';
import type { Vars } from '../engine/graph.ts';

export type Status = 'running' | 'waiting' | 'finished' | 'failed';
export interface RunRecord {
  id: string;
  status: Status;
  input: unknown;
  output: unknown;
  failure: string | null;
  vars: Vars;
  interrupts: Record<string, Interrupt & { nodeId: string; state: 'open' | 'answered'; dueAt?: number | null }>;
  steps: { nodeId: string; attempt: number; state: string; ms: number; error: string | null }[];
  sid?: string;
  startedAt?: string;
  lastAt?: string;
  endedAt?: string | null;
  workflowHash?: string;
  ratings?: { messageIndex: number; rating: 'up' | 'down' }[];
  stateVersion?: number;
  routes?: { nodeId: string; visit: number; case: string; reason: string }[];
}

// Windows can hold a file for a moment after it was written; a rename is tried again before it is given up.
const RENAME_TRIES = 40;
const RENAME_WAIT_MS = 25;
export function replaceFile(file: string, text: string): void {
  fs.writeFileSync(`${file}.tmp`, text);
  for (let attempt = 1; ; attempt++) {
    try { fs.renameSync(`${file}.tmp`, file); return; } catch (e) {
      if (attempt >= RENAME_TRIES || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_WAIT_MS);
    }
  }
}

const safe = (id: string): string => {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error('A run id is letters, digits, - and _, at most 80.');
  return id;
};

// One JSON file per run, replaced whole after every step, so a restart reads the last complete state.
export class FileRunStore {
  private readonly dir: string;
  constructor(dir: string) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }

  get(id: string): RunRecord | null {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, `${safe(id)}.json`), 'utf8')) as RunRecord; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  }

  save(run: RunRecord): void {
    const file = path.join(this.dir, `${safe(run.id)}.json`);
    replaceFile(file, JSON.stringify(run));
  }

  ids(): string[] { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json') && f !== 'release.json').map((f) => f.slice(0, -5)); }

  remove(id: string): boolean { try { fs.unlinkSync(path.join(this.dir, `${safe(id)}.json`)); return true; } catch { return false; } }

  byKey(key: string): string | null {
    try { return fs.readFileSync(this.keyFile(key), 'utf8'); } catch { return null; }
  }

  keep(key: string, runId: string): void { fs.writeFileSync(this.keyFile(key), runId); }

  private keyFile(key: string): string { return path.join(this.dir, `key-${Buffer.from(key).toString('hex').slice(0, 120)}.txt`); }
}
