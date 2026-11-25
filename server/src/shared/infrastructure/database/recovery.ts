import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../../atomic-write.ts';
import { DatabaseBusyError } from './lock.ts';

// What happened when a store of the data folder could not be opened. The old files are always moved, never copied, deleted or overwritten.
export type RecoverySubject = 'structured-database' | 'session-search-index';
export type RecoveryState = 'quarantining' | 'recovered-empty' | 'unavailable';
export type FailureKind = 'busy' | 'corrupt';
export interface RecoveryEntry {
  id: string;
  subject: RecoverySubject;
  at: string;
  kind: FailureKind;
  message: string;
  attempts: string[];
  original: string;
  quarantine: string | null;
  state: RecoveryState;
  reason: string | null;
}

const RECORD = 'database-recovery.json';
const KEEP = 50;
const BUSY_CODES = ['EBUSY', 'EAGAIN', 'EMFILE', 'ENFILE'];

export class DatabaseUnavailableError extends Error {}

export function classify(error: unknown): FailureKind {
  const code = (error as NodeJS.ErrnoException).code;
  return error instanceof DatabaseBusyError || (code && BUSY_CODES.includes(code)) || /\b(busy|locked)\b/i.test((error as Error).message ?? '') ? 'busy' : 'corrupt';
}

export function readRecovery(dataDir: string): RecoveryEntry[] {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, RECORD), 'utf8')) as { history?: unknown };
    return Array.isArray(raw.history) ? (raw.history as RecoveryEntry[]).filter((e) => e && typeof e.id === 'string' && typeof e.state === 'string') : [];
  } catch { return []; }
}

function save(dataDir: string, history: RecoveryEntry[]): void {
  writeAtomic(path.join(dataDir, RECORD), JSON.stringify({ history: history.slice(-KEEP) }, null, 2));
}

export function recordRecovery(dataDir: string, entry: RecoveryEntry): void {
  const history = readRecovery(dataDir);
  const at = history.findIndex((e) => e.id === entry.id);
  if (at >= 0) history[at] = entry; else history.push(entry);
  save(dataDir, history);
}

// Deterministic from the time, and never a name that is taken: an earlier quarantine is not touched.
export function quarantineTarget(original: string, now = new Date()): string {
  const base = `${original}.unreadable-${now.toISOString().replace(/:/g, '-')}`;
  let target = base;
  for (let n = 2; fs.existsSync(target); n++) target = `${base}-${n}`;
  return target;
}

export function newEntry(subject: RecoverySubject, original: string, kind: FailureKind, message: string, attempts: string[]): RecoveryEntry {
  const at = new Date().toISOString();
  return { id: `${subject}:${at}`, subject, at, kind, message, attempts, original, quarantine: null, state: 'quarantining', reason: null };
}

// A stop during recovery leaves an entry still "quarantining"; the next start settles it from what is on disk.
// Moved: the old files sit in the quarantine whether or not the new store was made. Not moved: nothing changed, so the
// entry is dropped and this start opens (and if need be recovers) the folder afresh.
export function settleInterrupted(dataDir: string, subject: RecoverySubject): void {
  const history = readRecovery(dataDir);
  if (!history.some((e) => e.subject === subject && e.state === 'quarantining')) return;
  save(dataDir, history.flatMap((e) => {
    if (e.subject !== subject || e.state !== 'quarantining') return [e];
    return e.quarantine && fs.existsSync(e.quarantine)
      ? [{ ...e, state: 'recovered-empty' as const, reason: 'ERZA was stopped during the recovery, after the old files were moved; the new store was created at the next start if it was missing.' }]
      : [];
  }));
}
