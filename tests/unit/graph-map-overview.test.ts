import { describe, expect, it } from 'vitest';
import { GraphMapBuilder, type MapProject } from '../../server/src/features/graph/map.ts';
import type { GraphRepository } from '../../server/src/features/graph/repository.ts';

const limits = { graphMapNodes: 40, graphMapShared: 30, graphMapDetail: 40, graphMapBadges: 3, graphMapGeneric: 4, graphMapLinkItems: 2 };
const slash = String.fromCharCode(92);
const p = (id: string, name: string, path: string, over: Partial<MapProject> = {}): MapProject => ({ id, name, kind: 'software', openCount: 0, lastWorked: null, addedAt: `2026-01-${10 + id.length}`, path: path.replaceAll('/', slash), identity: null, missing: false, ...over });
const lib = (projectId: string, name: string, ecosystem = 'npm') => ({ projectId, id: `lib:${ecosystem}:${name}`, kind: 'library' as const, label: name });
const uses = [
  ...['next', 'react', 'tailwindcss', 'axios'].flatMap((n) => [lib('nova', n), lib('front', n)]),
  lib('front', 'zustand'), lib('shop', 'react'), lib('shop', 'next'), lib('api', 'Microsoft.EntityFrameworkCore', 'nuget'),
];
const repo = { usesOf: async (ids: string[]) => uses.filter((u) => ids.includes(u.projectId)), lastExtracted: async () => '2026-01-01T00:00:00Z' } as unknown as GraphRepository;

describe('overview of an owner-like project set', () => {
  const projects = [
    p('nova', 'NOVA', 'D:/work/NOVA'), p('front', 'Frontend', 'D:/work/NOVA/Frontend'), p('shop', 'Shop', 'D:/work/shop', { identity: 'root:1' }),
    p('shop2', 'Shop (trial)', 'D:/live/shop', { identity: 'root:1' }), p('api', 'Billing', 'D:/work/billing'), p('docs', 'Notes', 'D:/work/notes', { kind: 'general' }), p('gone', 'Gone', 'D:/work/gone', { missing: true }),
  ];
  it('counts what is independent, groups by stack, and never counts a part or a copy as sharing', async () => {
    const o = await new GraphMapBuilder(async () => repo, limits).overview(projects);
    expect(o.counts).toEqual({ registered: 7, projects: 5, copies: 1, parts: 1 });
    expect(o.groups.map((g) => g.family)).toEqual(['React / Next.js', '.NET', 'Docs / general', 'Folder not found']);
    const nova = o.groups[0].cards.find((c) => c.name === 'NOVA')!;
    expect(nova).toMatchObject({ stack: ['Next.js', 'React', 'Tailwind'], parts: [{ id: 'front', name: 'Frontend', copies: 0 }] });
    expect(o.groups[0].cards.find((c) => c.name === 'Shop')?.copies).toEqual([{ id: 'shop2', name: 'Shop (trial)' }]);
    expect(o.libraries.map((l) => [l.label, l.cards.sort()])).toEqual([['next', ['nova', 'shop']], ['react', ['nova', 'shop']]]);
    expect(o.links).toEqual([]);
  });
});
