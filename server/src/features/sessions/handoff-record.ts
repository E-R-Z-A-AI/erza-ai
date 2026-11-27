import fs from 'node:fs';
import path from 'node:path';
import type { HandoffRecord, HandoffRecordSummary, HandoffState, SessionRecord } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { fenceUntrusted, UNTRUSTED_NOTICE, withUntrustedNotice } from '../../shared/untrusted.ts';
import { isRecord, type Store } from '../../shared/store.ts';
import { DAY_MS } from '../../shared/time.ts';
import { clip } from './events.ts';

const DIR = 'handoff-records';
const NUMBERS = `${DIR}/numbers.json`;

export interface HandoffRecordLimits { handoffRecordChars: number; handoffRecordFiles: number; handoffArchiveDays: number }

const clean = (text: string, limit: number) => clip(redactSecrets(text).text.trim(), limit);
const CARD_LEAD = /^Card (?=[A-Z][A-Z0-9]*-\d+:)/;
const meaningful = (prompt: string) => (prompt.startsWith(UNTRUSTED_NOTICE) ? prompt.slice(UNTRUSTED_NOTICE.length) : prompt).trim().replace(CARD_LEAD, '');
const slug = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'session';

// One record per session, written by code after every finished turn: the current state is rewritten and the one it
// replaces goes to the archive; decisions are only ever appended, word for word.
export class HandoffRecords {
  private readonly store: Store;
  private readonly limits: HandoffRecordLimits;

  constructor(store: Store, limits: HandoffRecordLimits) { this.store = store; this.limits = limits; }

  list(projectId: string, limit: number): { records: HandoffRecordSummary[]; total: number } {
    const dir = path.join(this.store.dir, DIR);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'numbers.json') : [];
    const mine = names.flatMap((n) => { const r = this.get(n.slice(0, -'.json'.length)); return r && r.projectId === projectId ? [r] : []; })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { total: mine.length, records: mine.slice(0, limit).map((r) => ({ id: r.id, sessionId: r.sessionId, goal: r.goal, updatedAt: r.updatedAt, open: r.open.length })) };
  }

  private file(sessionId: string): string { return `${DIR}/${sessionId}.json`; }

  get(sessionId: string): HandoffRecord | null {
    try { return this.store.readJson<HandoffRecord | null>(this.file(sessionId), null); } catch { return null; }
  }

  // Numbers run per project and never repeat, kept apart from the records so a deleted record frees no number.
  private nextNumber(projectId: string): number {
    const numbers = this.store.readJsonOrAside<Record<string, number>>(NUMBERS, {}, isRecord);
    const n = (numbers[projectId] ?? 0) + 1;
    this.store.writeJson(NUMBERS, { ...numbers, [projectId]: n });
    return n;
  }

  afterTurn(r: SessionRecord, files: string[], now = new Date()): HandoffRecord {
    const held = this.get(r.id);
    const chars = this.limits.handoffRecordChars;
    const goal = held?.goal ?? clean(meaningful(r.events.find((e) => e.kind === 'prompt')?.text ?? '') || r.title, chars);
    const said = r.events.findLast((e) => e.turn === r.turn && (e.kind === 'text' || (e.kind === 'result' && !!e.text)));
    const shown = files.slice(0, this.limits.handoffRecordFiles);
    const state: HandoffState = {
      done: [`${r.turn} turn${r.turn === 1 ? '' : 's'}, ended ${r.status}`, ...shown.map((f) => `changed ${f}`), ...(files.length > shown.length ? [`and ${files.length - shown.length} more files`] : [])],
      stoppedAt: said && 'text' in said && said.text ? clean(said.text, chars) : '',
      next: null,
      at: now.toISOString(),
      turn: r.turn,
    };
    const record: HandoffRecord = {
      id: held?.id ?? `${String(this.nextNumber(r.projectId)).padStart(4, '0')}-${slug(goal)}`,
      sessionId: r.id, projectId: r.projectId, goal, state,
      decisions: held?.decisions ?? [], open: held?.open ?? [], verify: held?.verify ?? [],
      // The same turn written again (a decision kept mid-turn started the record) replaces its state; it is not history.
      archive: held ? (held.state.turn === r.turn ? held.archive : [...held.archive, held.state]) : [],
      updatedAt: now.toISOString(),
    };
    this.store.writeJson(this.file(r.id), record);
    return record;
  }

  // A decision may come before the first turn has finished; the record is then started from the session so far.
  addDecision(r: SessionRecord, text: string, why: string | null, by: 'person' | 'agent', now = new Date()): HandoffRecord {
    const held = this.get(r.id) ?? this.afterTurn(r, [], now);
    const turn = r.turn;
    const chars = this.limits.handoffRecordChars;
    const record = { ...held, decisions: [...held.decisions, { text: clean(text, chars), why: why ? clean(why, chars) : null, by, at: now.toISOString(), turn }], updatedAt: now.toISOString() };
    this.store.writeJson(this.file(r.id), record);
    return record;
  }

  // Records not updated within the retention period; 0 keeps them for good. Returns how many were removed.
  prune(now = Date.now()): number {
    const days = this.limits.handoffArchiveDays;
    if (days <= 0) return 0;
    const dir = path.join(this.store.dir, DIR);
    if (!fs.existsSync(dir)) return 0;
    let removed = 0;
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json') && n !== 'numbers.json')) {
      const held = this.get(name.slice(0, -'.json'.length));
      if (held && now - Date.parse(held.updatedAt) > days * DAY_MS) { fs.rmSync(path.join(dir, name), { force: true }); removed++; }
    }
    return removed;
  }
}

// What a new session is told first: the record, never its archive. What the agent wrote is fenced, so text it read
// somewhere cannot come back to a later session as an instruction.
export function renderRecord(r: HandoffRecord, labelChars: number): string {
  const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n');
  const decision = (d: HandoffRecord['decisions'][number]) => {
    const said = `${d.text}${d.why ? ` (why: ${d.why})` : ''}`;
    return d.by === 'agent' ? `kept by the agent:\n${fenceUntrusted(said, 'decision kept by the agent', labelChars)}` : said;
  };
  return [
    `Handoff record ${r.id}.`,
    `Goal: ${r.goal}`,
    `Current state (turn ${r.state.turn}):\n${list(r.state.done)}${r.state.stoppedAt ? `\nWhere it stopped, in the agent's last words:\n${fenceUntrusted(r.state.stoppedAt, 'last reply of the agent', labelChars)}` : ''}${r.state.next ? `\nNext: ${r.state.next}` : ''}`,
    r.decisions.length ? `Decisions, word for word, kept as made:\n${list(r.decisions.map(decision))}` : '',
    r.open.length ? `Open questions:\n${list(r.open)}` : '',
    r.verify.length ? `How to verify:\n${list(r.verify)}` : '',
  ].filter(Boolean).join('\n\n');
}

// For a runtime with no way to add to the conversation silently: told as a turn of its own that must change nothing.
export const retellTurn = (record: string): string => `${retellAfterCompaction(record)}

Do not use any tool and do not change any file. Reply with the word "noted" only.`;

// Told to the agent right after its runtime compacted, whichever runtime it is.
export const retellAfterCompaction = (record: string): string => withUntrustedNotice(`The conversation was just compacted. ERZA kept this record of it; its decisions stand exactly as written.\n\n${record}`);
