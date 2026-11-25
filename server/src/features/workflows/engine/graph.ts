import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';

import type { AgentResume } from './port.ts';

export interface Arrival { node: string; port: string; resume?: AgentResume; held?: unknown }
export interface Parked { node: string; visit: number; state?: unknown }
// Everything the own runner needs to continue a run, kept in the run row.
export interface Vars {
  values: Record<string, unknown>;
  frontier: Arrival[];
  loops: Record<string, number>;
  each?: Record<string, { items: unknown[]; next: number }>;
  joins: Record<string, string[]>;
  parked: Record<string, Parked>;
  visits: number;
  stopAfter?: string;
}

export const initialVars = (def: WorkflowDefinition): Vars => ({
  values: Object.fromEntries(Object.keys(def.state).map((k) => [k, null])),
  frontier: [{ node: def.entry, port: 'in' }], loops: {}, each: {}, joins: {}, parked: {}, visits: 0,
});

export class Graph {
  readonly def: WorkflowDefinition;
  private readonly nodes: Map<string, WorkflowNode>;

  constructor(def: WorkflowDefinition) { this.def = def; this.nodes = new Map(def.nodes.map((n) => [n.id, n])); }

  node(id: string): WorkflowNode {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`The workflow has no node "${id}".`);
    return n;
  }

  edges(from: string, port: string): WorkflowEdge[] { return this.def.edges.filter((e) => e.from === from && e.fromPort === port); }

  // Distinct sources into a node, so a join knows how many branches to wait for.
  sources(to: string): number { return new Set(this.def.edges.filter((e) => e.to === to).map((e) => `${e.from}.${e.fromPort}`)).size; }
}

// A branch reaches a node: a join collects its branches and fires once per round, any other node is queued.
export function arrive(g: Graph, vars: Vars, edge: WorkflowEdge): void {
  const node = g.node(edge.to);
  if (node.type !== 'flow.join') { vars.frontier.push({ node: edge.to, port: edge.toPort }); return; }
  const wait = (node.config as { wait: 'all' | 'any' }).wait;
  const needed = g.sources(node.id);
  const held = new Set(vars.joins[node.id] ?? []);
  const first = held.size === 0;
  held.add(`${edge.from}.${edge.fromPort}`);
  const fire = wait === 'all' ? held.size >= needed : first;
  if (held.size >= needed) held.clear();
  vars.joins[node.id] = [...held];
  if (fire) vars.frontier.push({ node: node.id, port: edge.toPort });
}

export function follow(g: Graph, vars: Vars, from: string, port: string, only?: WorkflowEdge[]): void {
  for (const edge of only ?? g.edges(from, port)) arrive(g, vars, edge);
}

type Reducer = WorkflowDefinition['state'][string]['reducer'];
export function reduce(reducer: Reducer, held: unknown, given: unknown): unknown {
  if (reducer === 'append') return [...(Array.isArray(held) ? held : held == null ? [] : [held]), given];
  if (reducer === 'merge') return { ...(held && typeof held === 'object' ? held : {}), ...(given && typeof given === 'object' ? given : {}) };
  return given;
}

export function write(def: WorkflowDefinition, vars: Vars, writes: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(writes)) vars.values[key] = reduce(def.state[key]?.reducer ?? 'last', vars.values[key] ?? null, value);
}

// Every node with a path to the target, the target included: a test that stops after a step runs only these.
export function reaching(def: WorkflowDefinition, target: string): Set<string> {
  const found = new Set([target]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of def.edges) if (found.has(e.to) && !found.has(e.from)) { found.add(e.from); grew = true; }
  }
  return found;
}
