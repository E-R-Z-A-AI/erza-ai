import { describe, expect, it } from 'vitest';
import { foldProjects, type FoldInput } from '../../server/src/features/graph/map-fold.ts';
import { linksOf, sharedLibraries, type CardUses } from '../../server/src/features/graph/map-links.ts';
import { badgesOf, familyOf, GENERAL_FAMILY, UNKNOWN_FAMILY, type Dep } from '../../server/src/features/graph/map-stacks.ts';

const win = (path: string) => path.replaceAll("/", String.fromCharCode(92));
let n = 0;
const p = (name: string, path: string, identity: string | null = null): FoldInput => ({ id: name, name, path, addedAt: `2026-01-${String(10 + n++).padStart(2, '0')}`, identity });

const OWNER = [
  p('NOVA', win('D:/work/NOVA'), 'root:aaa'), p('Backend', win('D:/work/NOVA/Backend'), 'root:bbb'), p('Frontend', win('D:/work/NOVA/Frontend'), 'root:ccc'),
  p('events-project', win('D:/work/events-project')), p('events', win('D:/work/events-project/events')), p('events-client', win('D:/work/events-project/events-client')),
  p('orders-alpha docs', win('D:/rpos/orders-alpha')), p('OrdersDemo', win('D:/rpos/orders-alpha/OrdersDemo'), 'root:ddd'),
  p('OrdersDemo (kit trial)', win('D:/app-livetest/orders-kit'), 'root:ddd'), p('OrdersDemo (bench, no kit)', win('D:/app-livetest/orders-nokit'), 'root:ddd'),
  p('rota', win('D:/work/rota')), p('crm', win('D:/work/crm')),
];

describe('foldProjects', () => {
  const units = foldProjects(OWNER);
  const unit = (main: string) => units.find((u) => u.main === main)!;

  it('puts a project registered inside another project folder under it', () => {
    expect(unit('NOVA').parts).toEqual(['Backend', 'Frontend']);
    expect(unit('events-project').parts).toEqual(['events', 'events-client']);
    expect(units.some((u) => ['Backend', 'events'].includes(u.main))).toBe(false);
  });

  it('folds clones into the oldest copy, which then rides with the parent of the original', () => {
    expect(unit('orders-alpha docs').parts).toEqual(['OrdersDemo']);
    expect([...unit('orders-alpha docs').copies]).toEqual([['OrdersDemo', ['OrdersDemo (kit trial)', 'OrdersDemo (bench, no kit)']]]);
  });

  it('leaves independent projects alone: 12 registered make 5 projects', () => {
    expect(units.map((u) => u.main).sort()).toEqual(['NOVA', 'crm', 'events-project', 'orders-alpha docs', 'rota']);
  });

  it('matches paths case-insensitively and not by prefix alone', () => {
    const folded = foldProjects([p('a', win('C:/Repos/App')), p('b', win('c:/repos/app/web')), p('c', win('C:/Repos/App2'))]);
    expect(folded.map((u) => [u.main, u.parts])).toEqual([['a', ['b']], ['c', []]]);
  });

  it('does not call one repository registered twice (folder inside folder) a copy', () => {
    const folded = foldProjects([p('repo', win('C:/r'), 'root:x'), p('sub', win('C:/r/sub'), 'root:x')]);
    expect(folded).toHaveLength(1);
    expect(folded[0]).toMatchObject({ main: 'repo', parts: ['sub'] });
    expect(folded[0].copies.size).toBe(0);
  });
});

const dep = (ecosystem: string, name: string): Dep => ({ ecosystem, name });

describe('stack families and badges', () => {
  it('names the family from what the project depends on', () => {
    expect(familyOf([dep('npm', 'next'), dep('npm', 'react')], false)).toBe('React / Next.js');
    expect(familyOf([dep('npm', '@angular/core')], false)).toBe('Angular');
    expect(familyOf([dep('nuget', 'Dapper')], false)).toBe('.NET');
    expect(familyOf([dep('pypi', 'django')], false)).toBe('Python');
    expect(familyOf([dep('npm', 'hono'), dep('npm', 'vitest')], false)).toBe('Node / TypeScript');
    expect(familyOf([], true)).toBe(GENERAL_FAMILY);
    expect(familyOf([], false)).toBe(UNKNOWN_FAMILY);
  });

  it('badges the most telling frameworks, at most the limit, and the platform for .NET', () => {
    const next = [dep('npm', 'react'), dep('npm', 'next'), dep('npm', 'tailwindcss'), dep('npm', 'typescript'), dep('npm', 'zustand')];
    expect(badgesOf(next, 'React / Next.js', 3)).toEqual(['Next.js', 'React', 'Tailwind']);
    expect(badgesOf([dep('nuget', 'Microsoft.EntityFrameworkCore.SqlServer'), dep('nuget', 'Serilog')], '.NET', 3)).toEqual(['EF Core', '.NET']);
    expect(badgesOf(next, 'React / Next.js', 0)).toEqual([]);
  });
});

const uses = (id: string, over: Partial<CardUses>): CardUses => ({ id, libraries: new Set(), services: new Set(), envs: new Set(), ...over });

describe('links and shared libraries between independent projects', () => {
  const cards = [
    uses('a', { libraries: new Set(['react', 'zod']), services: new Set(['postgres']), envs: new Set(['database_url', 'port', 'stripe_key']) }),
    uses('b', { libraries: new Set(['react']), services: new Set(['postgres']), envs: new Set(['database_url', 'stripe_key']) }),
    uses('c', { libraries: new Set(['react', 'zod']), envs: new Set(['port']) }),
  ];

  it('links on enough shared services and settings names, and never on a library', () => {
    expect(linksOf(cards, 4, 2)).toEqual([{ a: 'a', b: 'b', via: [{ kind: 'service', label: 'postgres' }, { kind: 'env', label: 'database_url' }, { kind: 'env', label: 'stripe_key' }] }]);
    expect(linksOf([cards[0], cards[2]], 4, 2)).toEqual([]);
    expect(linksOf(cards, 4, 4)).toEqual([]);
  });

  it('ignores a name too many projects have', () => {
    expect(linksOf(cards, 2, 1).some((l) => l.via.some((v) => v.label === 'port'))).toBe(true);
    const crowd = ['a', 'b', 'c', 'd', 'e'].map((id) => uses(id, { services: new Set(['redis']) }));
    expect(linksOf(crowd, 4, 2)).toEqual([]);
  });

  it('lists libraries two or more independent projects use, most shared first, capped', () => {
    expect(sharedLibraries(cards, 5)).toEqual({ shared: [{ label: 'react', cards: ['a', 'b', 'c'] }, { label: 'zod', cards: ['a', 'c'] }], cut: false });
    expect(sharedLibraries(cards, 1)).toMatchObject({ cut: true });
  });
});
