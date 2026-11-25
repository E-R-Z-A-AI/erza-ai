import path from 'node:path';
import type { SessionEvent, SessionRecord, SessionStatus } from '../../../../contracts/api.ts';

export interface TurnWrite { path: string; from: string; at: string }
export interface SessionTurn { turn: number; asked: string; seq: number | null; from: string; to: string; writes: TurnWrite[] }
export interface SessionTurns { id: string; title: string; status: SessionStatus; turns: SessionTurn[] }

const inside = (root: string, absolute: string): string | null => {
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  return !relative || relative.startsWith('..') || path.isAbsolute(relative) ? null : relative;
};

// Each turn of a session, the person's words for it, and the project files its file tools reported writing.
// A session that worked in a separate copy writes outside the project root, so none of its files count here.
export function sessionTurns(record: SessionRecord, root: string): SessionTurns {
  const turns = new Map<number, SessionTurn>();
  const calls = new Map<string, Extract<SessionEvent, { kind: 'tool' }>>();
  for (const e of record.events) {
    let t = turns.get(e.turn);
    if (!t) turns.set(e.turn, (t = { turn: e.turn, asked: '', seq: null, from: e.at, to: e.at, writes: [] }));
    t.to = e.at;
    if (e.kind === 'prompt' && t.seq === null) { t.asked = e.text; t.seq = e.seq; }
    if (e.kind !== 'tool') continue;
    const key = `${e.turn}:${e.toolId}`;
    if (e.phase === 'call') { calls.set(key, e); continue; }
    if (e.isError) continue;
    const call = calls.get(key);
    for (const p of e.paths ?? call?.paths ?? []) {
      const relative = inside(root, path.resolve(record.root, p));
      if (relative) t.writes.push({ path: relative, from: call?.at ?? e.at, at: e.at });
    }
  }
  return { id: record.id, title: record.title, status: record.status, turns: [...turns.values()] };
}
