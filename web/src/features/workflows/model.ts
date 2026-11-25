import { typedPorts, type TypedKind } from '../../../../contracts/workflow-typed-question.ts';
import { stem } from './keys.ts';
import { startWith } from './defaults.ts';
import type { CanvasLayout, JsonSchema, NodeInfo, WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../../../contracts/workflows.ts';

export type Position = { x: number; y: number };
export interface Doc { def: WorkflowDefinition; layout: CanvasLayout }
export type Edit = { ok: true; doc: Doc } | { ok: false; reason: string };

export interface UpstreamValue { key: string; type: 'text' | 'number' | 'boolean' | 'json' | 'list' | 'file'; from: string; values?: string[] }

const NODE_ID = /^[A-Za-z][\w-]{0,63}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const cfg = (n: WorkflowNode): Record<string, unknown> => (n.config && typeof n.config === 'object' ? n.config as Record<string, unknown> : {});

// A data step keeps one value per entry of "sets"; an older stored one names a single "key".
export const setKeys = (c: Record<string, unknown>): string[] => (Array.isArray(c.sets) ? c.sets.flatMap((e) => (isObject(e) && typeof e.key === 'string' && e.key ? [e.key] : [])) : typeof c.key === 'string' && c.key ? [c.key] : []);

// The one state key a node keeps its result in: the "output" of a step, the first key of a data step.
export const writtenKey = (n: WorkflowNode): string | null => {
  const c = cfg(n);
  const key = n.type === 'data.set' ? setKeys(c)[0] : c.output;
  return typeof key === 'string' && key ? key : null;
};

// Every state key a step writes: its result and the secondary keys (a map's errors, a router's reason, a wait's address, a loop's counter).
const EXTRA_KEYS: Record<string, unknown> = { errors: { type: 'array' }, reason: { type: 'string' }, urlOutput: { type: 'string' }, history: { type: 'array' }, index: { type: 'integer' }, item: {} };
export const writtenKeys = (n: WorkflowNode): { key: string; schema: Record<string, unknown> }[] => {
  const c = cfg(n);
  const main = writtenKey(n);
  const extra = Object.entries(EXTRA_KEYS).flatMap(([field, schema]) => (typeof c[field] === 'string' && c[field] && (field !== 'item' || n.type === 'flow.foreach') ? [{ key: c[field] as string, schema: schema as Record<string, unknown> }] : []));
  const fields = (n.type === 'agent.loop' || n.type === 'knowledge.answer') && isObject(c.format) && c.format.kind === 'structured' && isObject(c.format.schema) ? c.format.schema : null;
  const verdict = { type: 'object', properties: { answer: {}, probability: { type: 'number' } } };
  const answer = n.type === 'model.ask_typed' ? verdict : n.type === 'knowledge.answer' ? { type: 'object', properties: { answer: fields ?? { type: 'string' }, found: { type: 'boolean' }, citations: { type: 'array' } } } : (fields ?? { type: 'string' });
  const more = n.type === 'data.set' ? setKeys(c).slice(1).map((key) => ({ key, schema: answer })) : [];
  return [...(main ? [{ key: main, schema: answer }] : []), ...more, ...extra];
};

export function portsOf(n: WorkflowNode, info: NodeInfo | undefined): { in: string[]; out: string[] } {
  const base = info?.ports ?? { in: ['in'], out: ['next'] };
  const cases = cfg(n).cases;
  const names = Array.isArray(cases) ? cases.flatMap((c) => (typeof c === 'string' ? [c] : c && typeof (c as { name?: unknown }).name === 'string' ? [(c as { name: string }).name] : [])) : [];
  if (n.type === 'model.ask_typed') {
    const typed = typedPorts({ kind: cfg(n).kind as TypedKind, choices: Array.isArray(cfg(n).choices) ? (cfg(n).choices as string[]) : undefined });
    return { in: base.in, out: typeof n.onError === 'object' ? [...typed.out, n.onError.route] : typed.out };
  }
  const out = n.type === 'flow.router' || n.type === 'flow.ai_router' || ((n.type === 'agent.persona' || n.type === 'agent.dispatch') && names.length) ? [...names, 'default'] : n.type === 'agent.loop' && cfg(n).unsure === true ? ['next', 'unsure'] : base.out;
  return { in: base.in, out: typeof n.onError === 'object' ? [...out, n.onError.route] : out };
}

const kindOf = (schema: JsonSchema | undefined): UpstreamValue['type'] => {
  const t = schema?.type;
  return t === 'number' || t === 'integer' ? 'number' : t === 'boolean' ? 'boolean' : t === 'array' ? 'list' : t === 'string' ? 'text' : 'json';
};

// What the steps before this one write: every node that can reach it, in the order the canvas reads.
export function upstreamValues(def: WorkflowDefinition, nodeId: string): UpstreamValue[] {
  const before = new Set<string>();
  const queue = [nodeId];
  while (queue.length) {
    const at = queue.pop()!;
    for (const e of def.edges) if (e.to === at && !before.has(e.from)) { before.add(e.from); queue.push(e.from); }
  }
  before.delete(nodeId);
  const found: UpstreamValue[] = [];
  for (const n of def.nodes) {
    if (!before.has(n.id)) continue;
    for (const { key } of writtenKeys(n)) {
      if (found.some((v) => v.key === key)) continue;
      const schema = def.state[key]?.schema;
      const values = Array.isArray(schema?.enum) ? (schema.enum as unknown[]).map(String) : undefined;
      found.push({ key, type: kindOf(schema), from: n.id, ...(values ? { values } : {}) });
      const fields = (n.type === 'agent.loop' || n.type === 'knowledge.answer') && isObject(schema?.properties) ? Object.entries(schema.properties as Record<string, JsonSchema>) : [];
      for (const [field, s] of fields) found.push({ key: `${key}.${field}`, type: kindOf(s), from: n.id, ...(Array.isArray(s.enum) ? { values: (s.enum as unknown[]).map(String) } : {}) });
    }
  }
  return found;
}

// The workflow declares exactly the state its steps write, so a person never edits a state list by hand.
export function syncState(def: WorkflowDefinition): WorkflowDefinition {
  const state: WorkflowDefinition['state'] = {};
  for (const n of def.nodes) for (const { key, schema } of writtenKeys(n)) state[key] = (n.type === 'agent.loop' || n.type === 'knowledge.answer') && key === writtenKey(n) ? { ...(def.state[key] ?? { reducer: 'last' as const }), schema } : def.state[key] ?? { schema, reducer: 'last' };
  return { ...def, state };
}

export { stepName } from '../../../../contracts/workflow-step-names.ts';

export const withNodes = (doc: Doc, nodes: WorkflowNode[], edges: WorkflowEdge[] = doc.def.edges): Doc => ({ ...doc, def: syncState({ ...doc.def, nodes, edges }) });

// A fresh config: the first choice of each choice, the smallest allowed number, the least list; text stays empty and is reported.
export function startingConfig(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
  for (const key of ((schema.required ?? []) as string[])) {
    const p = props[key] ?? {};
    if (Array.isArray(p.enum)) out[key] = p.enum[0];
    else if (p.type === 'integer' || p.type === 'number') out[key] = typeof p.minimum === 'number' ? p.minimum : 1;
    else if (p.type === 'array') out[key] = Array.from({ length: Number(p.minItems ?? 0) }, (_, i) => `${key.replace(/s$/, '')}${i + 1}`);
    else if (p.type === 'object' && p.properties && 'src' in (p.properties as object)) out[key] = { lang: 'cel', src: 'true' };
  }
  return out;
}

export function freshId(def: WorkflowDefinition, type: string): string {
  const base = stem(type);
  for (let i = 1; ; i++) { const id = i === 1 ? base : `${base}${i}`; if (!def.nodes.some((n) => n.id === id)) return id; }
}

export function addNode(doc: Doc, info: NodeInfo, at: Position): { doc: Doc; id: string } {
  const id = freshId(doc.def, info.type);
  const node: WorkflowNode = { id, type: info.type, config: startWith(info, id, doc.def, startingConfig(info.config)) };
  return { id, doc: { ...withNodes(doc, [...doc.def.nodes, node]), layout: { ...doc.layout, nodes: { ...doc.layout.nodes, [id]: at } } } };
}

// A workflow has one start step, its entry. Choosing a start changes the current one's type under the same name, place and
// connections, so undo and anything naming it still find it; with no start left (deleted), the new one becomes the entry.
// A non-start entry step is never replaced.
export function addStart(doc: Doc, info: NodeInfo, at: Position): { doc: Doc; id: string } {
  const old = doc.def.nodes.find((n) => n.id === doc.def.entry && n.type.startsWith('trigger.'));
  if (old) {
    if (old.type === info.type) return { id: old.id, doc };
    const node: WorkflowNode = { ...old, type: info.type, config: startWith(info, old.id, doc.def, startingConfig(info.config)) };
    const edges = doc.def.edges.filter((e) => e.from !== old.id || info.ports.out.includes(e.fromPort));
    return { id: old.id, doc: withNodes(doc, doc.def.nodes.map((n) => (n.id === old.id ? node : n)), edges) };
  }
  const placed = addNode(doc, info, at);
  const before = doc.def.nodes.find((n) => n.id === doc.def.entry);
  const lead = before && info.ports.out[0] ? [{ from: placed.id, fromPort: info.ports.out[0], to: before.id, toPort: 'in' }] : [];
  return { id: placed.id, doc: { ...placed.doc, def: { ...placed.doc.def, entry: placed.id, edges: [...placed.doc.def.edges, ...lead] } } };
}

export function removeNode(doc: Doc, id: string): Doc {
  const { [id]: _gone, ...positions } = doc.layout.nodes;
  return { ...withNodes(doc, doc.def.nodes.filter((n) => n.id !== id), doc.def.edges.filter((e) => e.from !== id && e.to !== id)), layout: { ...doc.layout, nodes: positions } };
}

export function renameNode(doc: Doc, id: string, next: string): Edit {
  if (next === id) return { ok: true, doc };
  if (!NODE_ID.test(next)) return { ok: false, reason: 'A name starts with a letter and has only letters, digits, - or _.' };
  if (doc.def.nodes.some((n) => n.id === next)) return { ok: false, reason: `A step is already called "${next}".` };
  const { [id]: at, ...rest } = doc.layout.nodes;
  const swap = (v: string) => (v === id ? next : v);
  return { ok: true, doc: {
    def: { ...doc.def, entry: swap(doc.def.entry), nodes: doc.def.nodes.map((n) => (n.id === id ? { ...n, id: next } : n)), edges: doc.def.edges.map((e) => ({ ...e, from: swap(e.from), to: swap(e.to) })) },
    layout: { ...doc.layout, nodes: at ? { ...rest, [next]: at } : rest },
  } };
}

export function setConfig(doc: Doc, id: string, config: unknown): Doc {
  return withNodes(doc, doc.def.nodes.map((n) => (n.id === id ? { ...n, config } : n)));
}

// A connection is refused with the reason, so a wrong one is never drawn.
export function connect(doc: Doc, infos: Map<string, NodeInfo>, from: string, fromPort: string, to: string, toPort: string): Edit {
  const a = doc.def.nodes.find((n) => n.id === from);
  const b = doc.def.nodes.find((n) => n.id === to);
  if (!a || !b) return { ok: false, reason: 'That step is not there any more.' };
  if (from === to) return { ok: false, reason: 'A step cannot lead back into itself.' };
  if (!portsOf(a, infos.get(a.type)).out.includes(fromPort)) return { ok: false, reason: `"${from}" has no exit called "${fromPort}".` };
  if (!portsOf(b, infos.get(b.type)).in.includes(toPort)) return { ok: false, reason: b.type.startsWith('trigger.') ? 'Nothing leads into a start step.' : `"${to}" has no entry called "${toPort}".` };
  if (doc.def.edges.some((e) => e.from === from && e.fromPort === fromPort && e.to === to && e.toPort === toPort)) return { ok: false, reason: 'Those two steps are already connected this way.' };
  const edge: WorkflowEdge = { from, fromPort, to, toPort, ...(a.type === 'flow.router' && fromPort !== 'default' ? { when: { lang: 'cel' as const, src: 'true' } } : {}) };
  return { ok: true, doc: { ...doc, def: { ...doc.def, edges: [...doc.def.edges, edge] } } };
}

export const removeEdge = (doc: Doc, index: number): Doc => ({ ...doc, def: { ...doc.def, edges: doc.def.edges.filter((_, i) => i !== index) } });

export function setWhen(doc: Doc, index: number, src: string): Doc {
  return { ...doc, def: { ...doc.def, edges: doc.def.edges.map((e, i) => (i === index ? { ...e, when: { lang: 'cel' as const, src } } : e)) } };
}

// Puts an already added step on an edge: from -> step -> to. The condition of a router case stays on the first half.
export function spliceEdge(doc: Doc, infos: Map<string, NodeInfo>, index: number, id: string): Edit {
  const e = doc.def.edges[index];
  const mid = doc.def.nodes.find((n) => n.id === id);
  if (!e || !mid) return { ok: false, reason: 'That connection is not there any more.' };
  const ports = portsOf(mid, infos.get(mid.type));
  if (!ports.in[0] || !ports.out[0]) return { ok: false, reason: ports.in[0] ? 'That step has no exit, so nothing could follow it.' : 'Nothing leads into that step.' };
  const edges = doc.def.edges.flatMap((x, i): WorkflowEdge[] => (i === index ? [{ ...e, to: id, toPort: ports.in[0] }, { from: id, fromPort: ports.out[0], to: e.to, toPort: e.toPort }] : [x]));
  return { ok: true, doc: { ...doc, def: { ...doc.def, edges } } };
}

export const between = (doc: Doc, index: number): Position | null => {
  const e = doc.def.edges[index];
  const a = e && doc.layout.nodes[e.from];
  const b = e && doc.layout.nodes[e.to];
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a ?? null;
};

export const canSwitchOff = (n: WorkflowNode): boolean => !n.type.startsWith('trigger.');

// Off when any of them is on, on when all are off; a start step is never switched off.
export function toggleOff(doc: Doc, ids: string[]): Doc {
  const mine = doc.def.nodes.filter((n) => ids.includes(n.id) && canSwitchOff(n));
  if (!mine.length) return doc;
  const off = !mine.every((n) => n.disabled);
  return withNodes(doc, doc.def.nodes.map((n) => {
    if (!mine.includes(n)) return n;
    const { disabled: _was, ...rest } = n;
    return off ? { ...rest, disabled: true } : rest;
  }));
}
