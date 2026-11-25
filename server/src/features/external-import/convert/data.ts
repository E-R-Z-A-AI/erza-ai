import type { DataRef } from '../expression/emit.ts';
import type { MainLink } from '../source/graph.ts';
import type { NodeMapping } from '../mapping/types.ts';

export interface DataDeps {
  main: readonly MainLink[];
  mapping: (name: string) => NodeMapping | undefined;
  key: (name: string) => string | undefined;
}

// Where each step's item lives, following steps that only pass items on; unclear when two different items could arrive.
export class DataMap {
  private readonly d: DataDeps;
  private readonly parents = new Map<string, string[]>();
  constructor(d: DataDeps) {
    this.d = d;
    for (const l of d.main) this.parents.set(l.to, [...new Set([...(this.parents.get(l.to) ?? []), l.from])]);
  }

  // A link back from a step this one leads to is a loop coming round, not where its item comes from.
  parentsOf(name: string): string[] {
    const all = this.parents.get(name) ?? [];
    const after = new Set<string>();
    for (const todo = [name]; todo.length;) { const at = todo.pop()!; for (const l of this.d.main) if (l.from === at && !after.has(l.to)) { after.add(l.to); todo.push(l.to); } }
    const before = all.filter((p) => !after.has(p));
    return before.length ? before : all;
  }

  // What the step with this name leaves for later steps to read.
  of(name: string, seen: ReadonlySet<string> = new Set()): DataRef {
    const m = this.d.mapping(name);
    const key = this.d.key(name);
    if (!m || m.erza === null || !key) return { problem: `it reads the step "${name}", which was not converted` };
    if (m.data === 'passes') return seen.has(name) ? { problem: 'it reads an item that goes round a loop' } : this.into(name, new Set([...seen, name]));
    if (m.data.root === 'inputs') return { path: m.data.result ? `inputs.${m.data.result}` : 'inputs', ...(m.data.alias ? { alias: m.data.alias } : {}) };
    return { path: `state.${key}${m.data.result ? `.${m.data.result}` : ''}`, ...(m.data.alias ? { alias: m.data.alias } : {}) };
  }

  // The item a step receives: its one parent's, or the same item from every parent.
  into(name: string, seen: ReadonlySet<string> = new Set()): DataRef {
    const parents = this.parentsOf(name);
    if (!parents.length) return { problem: 'no step comes before it, so it has no item to read' };
    const refs = parents.map((p) => this.of(p, seen));
    const first = refs[0]!;
    if (refs.length === 1 || refs.every((r) => JSON.stringify(r) === JSON.stringify(first))) return first;
    return { problem: 'more than one step leads into it, so which item it reads is unclear' };
  }

  // A list arrives when a step before it, through pass-on steps, leaves a list.
  afterList(name: string, seen: Set<string> = new Set()): boolean {
    return this.parentsOf(name).some((p) => {
      if (seen.has(p)) return false;
      seen.add(p);
      const m = this.d.mapping(p);
      return m?.produces === 'many' || (m?.data === 'passes' && this.afterList(p, seen));
    });
  }

  // Where a code step finds an item, as keys under its own inputs object: ['state', 'fetch', 'body'] or ['input'].
  static codePath(ref: DataRef): string[] | null {
    if ('problem' in ref) return null;
    const [root, ...rest] = ref.path.split('.');
    return root === 'inputs' ? ['input', ...rest] : [root!, ...rest];
  }
}
