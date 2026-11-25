import type { Artifact, OutputChange, OutputFile, OutputTurn } from '../../../../contracts/api.ts';
import { caseInsensitiveFs } from '../../shared/paths.ts';
import { isSensitive, type FileEntry } from './scan.ts';
import type { SessionTurn, SessionTurns } from './turns.ts';

// The restore point a turn stood before, and the paths that differ between it and the folder now; null when unread.
export interface TurnPoint { id: string; at: string; changes: Map<string, 'added' | 'changed' | 'deleted'> | null }
interface PickedFile { path: string; observed: boolean; writtenAt: string | null }
export interface PickedTurn { session: SessionTurns; turn: SessionTurn; files: Map<string, PickedFile> }
export interface OutputPicks { turns: PickedTurn[]; more: number; yours: FileEntry[] }

const keyOf = (p: string) => (caseInsensitiveFs ? p.toLowerCase() : p);
const CHANGE: Record<'added' | 'changed' | 'deleted', OutputChange> = { added: 'new', changed: 'changed', deleted: 'deleted' };
const RANK: Record<OutputChange, number> = { new: 0, changed: 1, deleted: 2, same: 3, unknown: 4 };

// A file belongs to the last turn whose file tool wrote it; a file no tool wrote belongs to the last turn running when
// it changed, as observed; anything else is the person's. Newest turns first, the rest counted.
export function pickOutputs(sessions: SessionTurns[], files: FileEntry[], o: { toleranceMs: number; limit: number }): OutputPicks {
  const byTurn = new Map<string, PickedTurn>();
  const turnOf = (session: SessionTurns, turn: SessionTurn) => {
    const id = `${session.id}:${turn.turn}`;
    let held = byTurn.get(id);
    if (!held) byTurn.set(id, (held = { session, turn, files: new Map() }));
    return held;
  };
  const latest = new Map<string, { session: SessionTurns; turn: SessionTurn; path: string; at: string }>();
  for (const session of sessions) {
    for (const turn of session.turns) {
      for (const w of turn.writes) {
        const key = keyOf(w.path);
        const held = latest.get(key);
        if (!held || held.at < w.at) latest.set(key, { session, turn, path: w.path, at: w.at });
      }
    }
  }
  for (const [key, w] of latest) turnOf(w.session, w.turn).files.set(key, { path: w.path, observed: false, writtenAt: w.at });

  const windows = sessions.flatMap((session) => session.turns.map((turn) => ({ session, turn, from: Date.parse(turn.from) - o.toleranceMs, to: Date.parse(turn.to) + o.toleranceMs })));
  const yours: FileEntry[] = [];
  for (const f of files) {
    const key = keyOf(f.path);
    if (latest.has(key)) continue;
    const at = Date.parse(f.modifiedAt);
    const during = windows.filter((w) => at >= w.from && at <= w.to).sort((a, b) => b.from - a.from)[0];
    if (during) turnOf(during.session, during.turn).files.set(key, { path: f.path, observed: true, writtenAt: null });
    else yours.push(f);
  }
  const turns = [...byTurn.values()].sort((a, b) => b.turn.to.localeCompare(a.turn.to));
  return { turns: turns.slice(0, o.limit), more: Math.max(0, turns.length - o.limit), yours };
}

export function outputTurns(picked: PickedTurn[], o: {
  entry: (path: string) => FileEntry | null;
  artifact: (f: FileEntry) => Artifact;
  point: (sessionId: string, turn: number) => TurnPoint | null;
  toleranceMs: number;
}): OutputTurn[] {
  return picked.map(({ session, turn, files }) => {
    const point = o.point(session.id, turn.turn);
    const out = [...files.values()].map((f): OutputFile => {
      const sensitive = isSensitive(f.path);
      const entry = o.entry(f.path);
      const kind = point?.changes?.get(f.path);
      const change: OutputChange = !entry ? 'deleted' : !point?.changes ? 'unknown' : kind ? CHANGE[kind] : 'same';
      const edited = !!entry && f.writtenAt !== null && Date.parse(entry.modifiedAt) > Date.parse(f.writtenAt) + o.toleranceMs;
      return { path: f.path, change, artifact: entry && !sensitive ? o.artifact(entry) : null, observed: f.observed, edited, sensitive };
    });
    out.sort((a, b) => Number(a.observed) - Number(b.observed) || RANK[a.change] - RANK[b.change] || a.path.localeCompare(b.path));
    return {
      sessionId: session.id, title: session.title, status: session.status, turn: turn.turn, asked: turn.asked || session.title, seq: turn.seq, at: turn.to,
      point: point ? { id: point.id, at: point.at } : null, files: out,
    };
  });
}
