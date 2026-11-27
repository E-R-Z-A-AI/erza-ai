import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditChain, AuditResponse, AuditRow } from '../../../../contracts/api.ts';
import type { AuditNote } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { writeAtomic } from '../../shared/atomic-write.ts';
import { redactSecrets } from '../../shared/redact.ts';

const GENESIS = '0'.repeat(64);
const DAMAGED_TAIL = 'damaged tail';
const TRUNCATED = 'entries removed';

type Head = { seq: number; hash: string };

export function rowHash(r: Omit<AuditRow, 'hash'>): string {
  const canonical = JSON.stringify([r.seq, r.at, r.actor, r.area, r.action, r.projectId ?? null, r.sessionId ?? null, r.detail, r.outcome, r.prevHash]);
  return createHash('sha256').update(canonical).digest('hex');
}

function parse(line: string): AuditRow | null {
  try {
    const r = JSON.parse(line) as AuditRow;
    return typeof r?.seq === 'number' && typeof r.hash === 'string' ? r : null;
  } catch { return null; }
}

// Rows in file order; null for a line that is not a row. rotated: an older file was rolled away, so the first kept row
// is trusted as the start of what remains.
// head: the last entry as recorded beside the log, so removing entries from its end shows.
export function verifyChain(rows: (AuditRow | null)[], rotated: boolean, head: Head | null = null): AuditChain {
  const first = rows[0];
  const anchored = !rows.length ? 'empty' : rotated && !(first?.seq === 1 && first.prevHash === GENESIS) ? 'rotated' : 'genesis';
  const broken = (seq: number, problem: string): AuditChain => ({ ok: false, rows: rows.length, firstBrokenSeq: seq, problem, anchored });
  let prev: AuditRow | null = null;
  const damaged: number[] = [];
  for (const [i, r] of rows.entries()) {
    // A line cut short by a crash is set aside on the next start, and the entry recording that follows it.
    const next = rows[i + 1];
    if (!r && next?.area === 'audit' && next.action === DAMAGED_TAIL) { damaged.push(next.seq); continue; }
    if (!r) return broken(prev ? prev.seq + 1 : 1, 'A line of the log is not a readable entry.');
    if (prev && r.seq !== prev.seq + 1) return broken(prev.seq + 1, 'An entry is missing or out of order.');
    if (prev ? r.prevHash !== prev.hash : !rotated && (r.seq !== 1 || r.prevHash !== GENESIS)) return broken(r.seq, 'This entry does not follow the one before it.');
    if (rowHash(r) !== r.hash) return broken(r.seq, 'This entry was changed after it was written.');
    if (r.area === 'audit' && r.action === TRUNCATED) return broken(r.seq, r.detail);
    prev = r;
  }
  if (head && (!prev || prev.seq < head.seq || (prev.seq === head.seq && prev.hash !== head.hash))) {
    return broken((prev?.seq ?? 0) + 1, `The log ends at entry ${prev?.seq ?? 0}, but entry ${head.seq} had been written: entries were removed from its end.`);
  }
  const problem = damaged.length ? `A partly written line was set aside before entr${damaged.length === 1 ? 'y' : 'ies'} ${damaged.join(', ')}, after the app stopped while writing it.` : null;
  return { ok: true, rows: rows.length, firstBrokenSeq: null, problem, anchored };
}

export interface AuditQuery { limit?: number; projectId?: string; area?: string }

// Append-only and hash-chained, with the last entry recorded beside it: tamper-evident, not tamper-proof. Deleting the log and its head together is indistinguishable from a fresh start.
export class AuditLog {
  private readonly config: Config;
  private readonly rolled: string;
  private readonly head: string;
  private last: Head;
  private size = 0;
  private readonly listeners = new Set<(row: AuditRow) => void>();

  constructor(config: Config) {
    this.config = config;
    this.rolled = `${config.auditFile}.1`;
    this.head = `${config.auditFile}.head`;
    fs.mkdirSync(path.dirname(config.auditFile), { recursive: true });
    const ended = this.endWithNewline();
    const { rows } = this.read();
    const tail = rows.findLast((r) => r !== null);
    this.last = tail ? { seq: tail.seq, hash: tail.hash } : { seq: 0, hash: GENESIS };
    const recorded = this.readHead();
    // Recorded as an entry, so the removal stays visible after the head moves on.
    if (recorded && (recorded.seq > this.last.seq || (recorded.seq === this.last.seq && recorded.hash !== this.last.hash))) {
      this.record({ actor: 'app', area: 'audit', action: TRUNCATED, detail: `The log ended at entry ${this.last.seq}, but entry ${recorded.seq} had been written: entries were removed while the app was not running.`, outcome: 'detected' });
    }
    if (ended && rows.at(-1) === null) this.record({ actor: 'app', area: 'audit', action: DAMAGED_TAIL, detail: 'The last line of the log was only partly written, probably because the app stopped while writing it. It was set aside.', outcome: 'repaired' });
  }

  // Without this, the next entry would be glued to a cut-off line and the chain read as broken from there on.
  private endWithNewline(): boolean {
    const file = this.config.auditFile;
    try {
      const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
      this.size = size;
      if (!size) return false;
      const last = Buffer.alloc(1);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, last, 0, 1, size - 1); } finally { fs.closeSync(fd); }
      if (last[0] === 0x0a) return false;
      fs.appendFileSync(file, '\n', 'utf8');
      this.size++;
      return true;
    } catch (error) {
      console.warn(`The audit log could not be checked: ${(error as Error).message}`);
      return false;
    }
  }

  onRecord(listener: (row: AuditRow) => void): void { this.listeners.add(listener); }

  // Never throws: a failed audit write must not break the action it records.
  record = (note: AuditNote): void => {
    try {
      const flat = redactSecrets(note.detail ?? '').text.replace(/\s+/g, ' ').trim();
      const limit = this.config.auditDetailChars;
      const body: Omit<AuditRow, 'hash'> = {
        seq: this.last.seq + 1, at: new Date().toISOString(), actor: note.actor, area: note.area, action: note.action,
        ...(note.projectId ? { projectId: note.projectId } : {}), ...(note.sessionId ? { sessionId: note.sessionId } : {}),
        detail: flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat, outcome: note.outcome, prevHash: this.last.hash,
      };
      const hash = rowHash(body);
      const line = `${JSON.stringify({ ...body, hash })}\n`;
      const file = this.config.auditFile;
      const bytes = Buffer.byteLength(line);
      const known = this.verified?.key === this.stamp() ? this.verified.chain : null;
      const rotate = this.size > 0 && this.size + bytes > this.config.auditRotateBytes;
      if (rotate) { fs.renameSync(file, this.rolled); this.size = 0; }
      fs.appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 });
      this.size += bytes;
      // Our own row follows the verified chain, so the result moves on without reading the log again.
      this.verified = known?.ok && !rotate ? { key: this.stamp(), chain: { ...known, rows: known.rows + 1, anchored: known.anchored === 'empty' ? 'genesis' : known.anchored } } : null;
      this.last = { seq: body.seq, hash };
      writeAtomic(this.head, JSON.stringify(this.last), { mode: 0o600, sync: false });
      for (const listener of this.listeners) try { listener({ ...body, hash }); } catch { /* a listener must not undo the write */ }
    } catch (error) {
      console.warn(`The audit log could not be written: ${(error as Error).message}`);
    }
  };

  private verified: { key: string; chain: AuditChain } | null = null;

  // Size and modification time of both files: a change made outside ERZA alters one of them and forces a full check.
  private stamp(): string {
    const of = (f: string) => { try { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } };
    return `${of(this.config.auditFile)}|${of(this.rolled)}`;
  }

  chain(): AuditChain {
    const key = this.stamp();
    if (this.verified?.key === key) return this.verified.chain;
    const { rows, rotated } = this.read();
    const chain = verifyChain(rows, rotated, this.readHead());
    this.verified = { key, chain };
    return chain;
  }

  snapshot(q: AuditQuery = {}): AuditResponse {
    const { rows } = this.read();
    const cap = this.config.auditListLimit;
    const limit = Math.min(q.limit && q.limit > 0 ? q.limit : cap, cap);
    const picked = rows.filter((r): r is AuditRow => r !== null && (!q.projectId || r.projectId === q.projectId) && (!q.area || r.area === q.area));
    return { rows: picked.reverse().slice(0, limit), chain: this.chain() };
  }

  // Every row still kept, oldest first, without the list cap.
  kept(): AuditRow[] { return this.read().rows.filter((r): r is AuditRow => r !== null); }

  private readHead(): Head | null {
    try {
      const h = JSON.parse(fs.readFileSync(this.head, 'utf8')) as Head;
      return typeof h?.seq === 'number' && typeof h.hash === 'string' ? h : null;
    } catch { return null; }
  }

  private read(): { rows: (AuditRow | null)[]; rotated: boolean } {
    const rotated = fs.existsSync(this.rolled);
    const lines = [this.rolled, this.config.auditFile].flatMap((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()) : []));
    return { rows: lines.map(parse), rotated };
  }
}
