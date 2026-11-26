import type { ProjectWorkflowRole, WorkflowDefinition } from '../../../../../contracts/workflows.ts';

type Loose = Record<string, unknown> | undefined;
const maps = (def: WorkflowDefinition) => def.nodes.filter((n) => n.type === 'flow.map' && !n.disabled);
const childOf = (config: unknown) => { const id = (config as Loose)?.workflowId; return typeof id === 'string' ? id : null; };

// What a workflow does in its project, read from its published definition: a loop over the board's ready cards,
// a loop over other items, the per-item workflow a loop starts, or a single run.
export function workflowRole(id: string, def: WorkflowDefinition, linked: { id: string; name: string; def: WorkflowDefinition }[]): { role: ProjectWorkflowRole; partOf: string | null } {
  const parent = linked.find((o) => o.id !== id && maps(o.def).some((m) => childOf(m.config) === id));
  if (parent) return { role: 'per-item', partOf: parent.name };
  const found = maps(def);
  if (!found.length) return { role: 'once', partOf: null };
  const cards = def.nodes.some((n) => n.type === 'board.ready' && !n.disabled) || found.some((m) => ((m.config as Loose)?.refill as Loose)?.from === 'board.ready');
  return { role: cards ? 'cards' : 'items', partOf: null };
}

// The agent steps each item goes through, in the order the definition lists them.
export function itemSteps(def: WorkflowDefinition, child: (workflowId: string) => WorkflowDefinition | null): string[] {
  const id = maps(def).map((m) => childOf(m.config)).find((x) => x !== null);
  const inner = id ? child(id) : null;
  return inner ? inner.nodes.filter((n) => n.type === 'agent.persona' && !n.disabled).map((n) => n.id) : [];
}
