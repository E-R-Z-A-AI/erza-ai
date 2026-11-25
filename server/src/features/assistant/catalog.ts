import { VIEW_IDS, type AssistantRoute, type ViewId } from '../../../../contracts/api.ts';

export interface Named { id: string; name: string }
export interface CatalogInput { projects: Named[]; skills: Named[]; schedules: Named[]; views?: readonly ViewId[] }
export type TargetKind = 'project' | 'skill' | 'schedule' | 'view';
export interface Target { kind: TargetKind; id: string; name: string }

// Which kinds of target each route may carry; a route outside this table carries none.
export const ROUTE_TARGETS: Partial<Record<AssistantRoute, readonly TargetKind[]>> = {
  session: ['project'], skill: ['skill'], schedule: ['schedule'], open: ['view', 'project'],
};
export const NO_TARGET = 'none';

// Every target the model may name, keyed by a readable "kind:name" the model copies exactly; names that collide get a number.
export class Catalog {
  readonly targets = new Map<string, Target>();

  constructor(input: CatalogInput, limit: number) {
    const add = (kind: TargetKind, items: Named[]) => {
      for (const { id, name } of items.slice(0, limit)) {
        const base = `${kind}:${name.replace(/\s+/g, ' ').trim() || id}`;
        let key = base;
        for (let n = 2; this.targets.has(key); n++) key = `${base} (${n})`;
        this.targets.set(key, { kind, id, name });
      }
    };
    add('project', input.projects);
    add('skill', input.skills);
    add('schedule', input.schedules);
    add('view', (input.views ?? VIEW_IDS).map((v) => ({ id: v, name: v })));
  }

  keys(kind: TargetKind): string[] { return [...this.targets].filter(([, t]) => t.kind === kind).map(([k]) => k); }

  keyOf(kind: TargetKind, id: string): string | null { return [...this.targets].find(([, t]) => t.kind === kind && t.id === id)?.[0] ?? null; }
}
