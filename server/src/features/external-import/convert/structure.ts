import type { WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { Port } from '../mapping/types.ts';
import type { MainLink } from '../source/graph.ts';
import { uniqueId } from './keys.ts';

export interface Built { id: string; name: string; node: WorkflowNode | null; ports: Readonly<Record<number, Port>>; position: [number, number] | null }
export interface StructureDeps { ports(type: string, config: unknown): { in: string[]; out: string[] }; isTrigger(type: string): boolean }
export interface Structure { nodes: WorkflowNode[]; edges: WorkflowEdge[]; entry: string; added: { start: string | null; end: string | null }; notes: Map<string, string[]> }

const edgeKey = (e: WorkflowEdge) => `${e.from}\0${e.fromPort}\0${e.to}\0${e.toPort}`;

function rewire(edges: WorkflowEdge[], pass: string): WorkflowEdge[] {
  const ins = edges.filter((e) => e.to === pass && e.from !== pass);
  const outs = edges.filter((e) => e.from === pass && e.to !== pass);
  return [...edges.filter((e) => e.to !== pass && e.from !== pass), ...ins.flatMap((i) => outs.map((o) => ({ from: i.from, fromPort: i.fromPort, to: o.to, toPort: o.toPort, ...(i.when ? { when: i.when } : {}) })))];
}

function reachable(edges: WorkflowEdge[], from: string, port: string, stop: string): Set<string> {
  const seen = new Set<string>();
  const todo = edges.filter((e) => e.from === from && e.fromPort === port).map((e) => e.to);
  while (todo.length) { const id = todo.pop()!; if (id === stop || seen.has(id)) continue; seen.add(id); todo.push(...edges.filter((e) => e.from === id).map((e) => e.to)); }
  return seen;
}

// Links become edges through each step's ports; pass-on steps vanish and their links join; one trigger starts it and every open path ends.
export function assemble(steps: readonly Built[], main: readonly MainLink[], d: StructureDeps): Structure {
  const notes = new Map<string, string[]>();
  const note = (id: string, text: string) => notes.set(id, [...(notes.get(id) ?? []), text]);
  const byName = new Map(steps.map((s) => [s.name, s]));
  const real = steps.filter((s): s is Built & { node: WorkflowNode } => s.node !== null);
  const ports = new Map(real.map((s) => [s.id, d.ports(s.node.type, s.node.config)]));
  let edges: WorkflowEdge[] = [];
  for (const l of main) {
    const a = byName.get(l.from);
    const b = byName.get(l.to);
    if (!a || !b) continue;
    const p = a.node ? (a.ports[l.output] ?? { port: ports.get(a.id)?.out[0] ?? 'next' }) : { port: 'next' };
    if (b.node && !ports.get(b.id)?.in.length) { note(b.id, 'a link into it was dropped: a trigger starts a run and takes no link'); continue; }
    edges.push({ from: a.id, fromPort: p.port, to: b.id, toPort: 'in', ...(p.when ? { when: { lang: 'cel', src: p.when } } : {}) });
  }
  for (const s of steps) if (!s.node) edges = rewire(edges, s.id);
  edges = [...new Map(edges.map((e) => [edgeKey(e), e])).values()];

  for (const s of real.filter((x) => x.node.type === 'flow.foreach')) {
    const body = reachable(edges, s.id, 'body', s.id);
    edges = edges.map((e) => (e.to === s.id && body.has(e.from) ? { ...e, toPort: 'again' } : e));
  }

  const nodes = real.map((s) => s.node);
  const ids = nodes.map((n) => n.id);
  const triggers = real.filter((s) => d.isTrigger(s.node.type)).sort((a, b) => (a.position?.[0] ?? 0) - (b.position?.[0] ?? 0) || (a.position?.[1] ?? 0) - (b.position?.[1] ?? 0));
  let entry = triggers[0]?.id;
  let start: string | null = null;
  for (const t of triggers.slice(1)) note(t.id, 'ERZA starts a workflow from one trigger; this one was kept, but nothing starts the run from it. Make it its own workflow or delete it');
  if (!entry) {
    start = uniqueId('start', ids);
    const roots = nodes.filter((n) => !edges.some((e) => e.to === n.id));
    nodes.unshift({ id: start, type: 'trigger.manual', config: {} });
    for (const r of roots.length ? roots : nodes.slice(1, 2)) edges.push({ from: start, fromPort: 'next', to: r.id, toPort: 'in' });
    entry = start;
  }

  let end: string | null = null;
  for (const s of real) {
    const type = s.node.type;
    if (type === 'flow.end') continue;
    const out = ports.get(s.id)?.out ?? [];
    const required = type === 'flow.router' ? out : type === 'flow.foreach' ? ['done'] : out.slice(0, 1);
    for (const port of required.filter((p) => !edges.some((e) => e.from === s.id && e.fromPort === p))) {
      end ??= uniqueId('end', [...ids, ...(start ? [start] : [])]);
      const when = Object.values(s.ports).find((p) => p.port === port)?.when;
      edges.push({ from: s.id, fromPort: port, to: end, toPort: 'in', ...(when ? { when: { lang: 'cel', src: when } } : {}) });
    }
  }
  if (end) nodes.push({ id: end, type: 'flow.end', config: {} });
  return { nodes, edges, entry, added: { start, end }, notes };
}
