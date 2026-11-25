import type { OutputChange, OutputFile, OutputTurn, SessionStatus } from '../../../../contracts/api.ts';

export interface SessionBlock { sessionId: string; title: string; status: SessionStatus; at: string; turns: OutputTurn[] }
// One file as the reader opens it, with the turn that last wrote it.
export interface Opened { path: string; turn: OutputTurn | null }

// Turns come newest first; a session's turns stay together under it, the session placed where its newest turn is.
export function sessionBlocks(turns: OutputTurn[]): SessionBlock[] {
  const blocks = new Map<string, SessionBlock>();
  for (const t of turns) {
    const held = blocks.get(t.sessionId);
    if (held) held.turns.push(t);
    else blocks.set(t.sessionId, { sessionId: t.sessionId, title: t.title, status: t.status, at: t.at, turns: [t] });
  }
  return [...blocks.values()];
}

export const changed = (f: OutputFile): boolean => f.change === 'new' || f.change === 'changed' || f.change === 'deleted';

// What a turn did, counted, for a line under a turn with many files.
export function tally(files: OutputFile[]): [OutputChange | 'observed', number][] {
  const counts = new Map<OutputChange | 'observed', number>();
  for (const f of files) { const k = f.observed ? 'observed' : f.change; counts.set(k, (counts.get(k) ?? 0) + 1); }
  return (['new', 'changed', 'deleted', 'same', 'unknown', 'observed'] as const).flatMap((k) => (counts.has(k) ? [[k, counts.get(k)!] as [OutputChange | 'observed', number]] : []));
}

// The files the reader can open, in list order; [ and ] walk the ones a turn changed.
export function openable(blocks: SessionBlock[]): Opened[] {
  return blocks.flatMap((b) => b.turns.flatMap((t) => t.files.filter((f) => f.artifact).map((f) => ({ path: f.path, turn: t }))));
}

export function step(list: Opened[], from: string | null, by: 1 | -1, only: (o: Opened) => boolean = () => true): Opened | null {
  const candidates = list.filter(only);
  if (!candidates.length) return null;
  const at = list.findIndex((o) => o.path === from);
  if (at < 0) return by > 0 ? candidates[0] : candidates.at(-1)!;
  const ahead = by > 0 ? list.slice(at + 1) : list.slice(0, at).reverse();
  return ahead.find(only) ?? null;
}

// The turn that last wrote a file, for a file opened from the full listing.
export function turnOf(turns: OutputTurn[], path: string): OutputTurn | null {
  return turns.find((t) => t.files.some((f) => f.path === path)) ?? null;
}
