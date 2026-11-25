import type { InboxItem, InboxKind } from '../../../../contracts/api.ts';

export type InboxLine = InboxItem & { repeats?: InboxItem[] };

// Lines that say the same thing in the same place become one line that stands for all of them.
export function mergeRepeats(items: InboxItem[]): InboxLine[] {
  const first = new Map<string, InboxLine>();
  const out: InboxLine[] = [];
  for (const i of items) {
    const key = JSON.stringify([i.kind, i.projectId, i.title, i.detail ?? '', i.action?.label ?? '', i.open.view, i.open.workflowId ?? '', i.members || i.approval ? i.id : '']);
    const head = first.get(key);
    if (head) head.repeats!.push(i);
    else { const line: InboxLine = { ...i, repeats: [i] }; first.set(key, line); out.push(line); }
  }
  return out.map((l) => (l.repeats!.length > 1 ? l : items.find((i) => i.id === l.id)!));
}

// The first few of each kind keep their place; the rest of that kind become one line after the last shown.
export function folded<T extends { kind: InboxKind }>(items: T[], cap: number): (T | { kind: InboxKind; more: number })[] {
  const total = new Map<InboxKind, number>();
  for (const i of items) total.set(i.kind, (total.get(i.kind) ?? 0) + 1);
  const seen = new Map<InboxKind, number>();
  return items.flatMap((i) => {
    const n = (seen.get(i.kind) ?? 0) + 1;
    seen.set(i.kind, n);
    const left = total.get(i.kind)! - cap;
    return n < cap ? [i] : n === cap ? (left > 0 ? [i, { kind: i.kind, more: left }] : [i]) : [];
  });
}

export const MEMORIES = 'memories';
// One card on Home: a single line, or the lines folded into it.
export interface Card { id: string; group: boolean; lines: InboxLine[] }

export const itemsOf = (card: Card): InboxItem[] => card.lines.flatMap((l) => l.repeats ?? [l]);

// Identical lines fold into one card, and several memories into one; "One by one" (split) undoes either.
export function buildCards(items: InboxItem[], split: ReadonlySet<string>): Card[] {
  const lines = mergeRepeats(items).flatMap((l) => (l.repeats && l.repeats.length > 1 && split.has(l.id) ? l.repeats : [l]));
  const memories = lines.filter((l) => l.kind === 'memory' && l.action);
  const fold = memories.length > 1 && !split.has(MEMORIES);
  const cards: Card[] = [];
  for (const l of lines) {
    if (fold && memories.includes(l)) {
      if (!cards.some((c) => c.id === MEMORIES)) cards.push({ id: MEMORIES, group: true, lines: memories });
    } else cards.push({ id: l.id, group: false, lines: [l] });
  }
  return cards;
}
