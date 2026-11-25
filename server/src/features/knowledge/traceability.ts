import type { HarnessSpec, TaskDetail } from '../../../../contracts/api.ts';

export interface SpecText { rel: string; base: string; text: string }
export type Criterion = HarnessSpec['criteria'][number];

// Dependencies come only from the header line, so a link elsewhere in the text never counts as one.
export function dependsOn(text: string, specs: SpecText[]): string[] {
  const line = /^\*\*Depends on:\*\*([^\n]*)/m.exec(text)?.[1] ?? '';
  const named = [...line.split('·')[0].matchAll(/\]\(([^)#\s]+\.md)\)/g)].map((m) => m[1].split('/').pop()!);
  return specs.filter((s) => named.includes(s.base)).map((s) => s.rel);
}

// Criteria under the acceptance heading, each with its stable id: "- **AC-2** text".
export function criteriaOf(text: string): { id: string; text: string }[] {
  const section = /^##\s+\d*\.?\s*Acceptance criteria[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text)?.[1] ?? '';
  return [...section.matchAll(/^\s*[-*]\s+\*\*(AC-\d+)\*\*\s*([^\n]*)/gm)].map((m) => ({ id: m[1], text: m[2].trim() }));
}

const taskText = (t: TaskDetail) => [...t.readsFirst, ...t.needs, ...t.sections.map((s) => s.text)].join('\n');

// A task covers a criterion by naming specs/<file>#AC-n; the id must end there, so AC-1 never matches AC-12.
export function coverage(base: string, criteria: { id: string; text: string }[], tasks: TaskDetail[]): Criterion[] {
  return criteria.map((c) => {
    const pattern = new RegExp(`specs/${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#${c.id}(?![0-9])`);
    return { ...c, tasks: tasks.filter((t) => pattern.test(taskText(t))).map((t) => t.key) };
  });
}

const isDone = (t: TaskDetail | undefined) => (t?.fields.state ?? '').toLowerCase() === 'done';

export function builtState(criteria: Criterion[], readers: string[], tasks: TaskDetail[]): HarnessSpec['built'] {
  if (!readers.length) return null;
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const covered = criteria.filter((c) => c.tasks.some((k) => isDone(byKey.get(k)))).length;
  if (criteria.length && covered === criteria.length) return 'done';
  return covered > 0 ? 'partial' : 'none';
}

// Each spec once, and each dependency cycle reported once, however many specs it passes through.
export function dependencyLinks(specs: { path: string; dependsOn: string[] }[]): { dependedBy: Map<string, string[]>; cycles: string[][] } {
  const dependedBy = new Map<string, string[]>(specs.map((s) => [s.path, []]));
  for (const s of specs) for (const d of s.dependsOn) dependedBy.get(d)?.push(s.path);
  const graph = new Map(specs.map((s) => [s.path, s.dependsOn]));
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const state = new Map<string, 'open' | 'done'>();
  const visit = (rel: string, trail: string[]) => {
    if (state.get(rel) === 'done') return;
    if (state.get(rel) === 'open') {
      const cycle = trail.slice(trail.indexOf(rel));
      const key = [...cycle].sort().join('|');
      if (!seen.has(key)) { seen.add(key); cycles.push(cycle); }
      return;
    }
    state.set(rel, 'open');
    for (const d of graph.get(rel) ?? []) visit(d, [...trail, rel]);
    state.set(rel, 'done');
  };
  for (const s of specs) visit(s.path, []);
  return { dependedBy, cycles };
}
