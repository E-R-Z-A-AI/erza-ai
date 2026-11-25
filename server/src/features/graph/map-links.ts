import type { GraphMapLink, GraphMapShared } from '../../../../contracts/graph-map.ts';

export interface CardUses { id: string; libraries: Set<string>; services: Set<string>; envs: Set<string> }

const users = (cards: CardUses[], pick: (c: CardUses) => Set<string>): Map<string, string[]> => {
  const by = new Map<string, string[]>();
  for (const c of cards) for (const label of pick(c)) by.set(label, [...(by.get(label) ?? []), c.id]);
  return by;
};

// Independent projects only: the cards are already folded, so a parent and its parts never appear as two. Cards are linked
// when they share enough services and settings names; a name nearly everyone has says nothing, and one or two are chance.
export function linksOf(cards: CardUses[], generic: number, minItems: number): GraphMapLink[] {
  const pairs = new Map<string, GraphMapLink>();
  const add = (kind: 'service' | 'env', by: Map<string, string[]>) => {
    for (const [label, ids] of by) {
      if (ids.length < 2 || ids.length > generic) continue;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`;
        const link = pairs.get(key) ?? { a: ids[i], b: ids[j], via: [] };
        link.via.push({ kind, label });
        pairs.set(key, link);
      }
    }
  };
  add('service', users(cards, (c) => c.services));
  add('env', users(cards, (c) => c.envs));
  return [...pairs.values()].filter((l) => l.via.length >= minItems).sort((x, y) => y.via.length - x.via.length);
}

export function sharedLibraries(cards: CardUses[], limit: number): { shared: GraphMapShared[]; cut: boolean } {
  const all = [...users(cards, (c) => c.libraries)].filter(([, ids]) => ids.length > 1).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  return { shared: all.slice(0, limit).map(([label, ids]) => ({ label, cards: ids })), cut: all.length > limit };
}
