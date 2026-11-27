import type { WorkflowDefinition, WorkflowNode } from '../../../../contracts/workflows.ts';

const GENERIC: Record<string, string> = {
  'agent.loop': 'answer', 'agent.persona': 'answer', 'agent.dispatch': 'report', 'model.call': 'answer', 'code.run': 'result', 'knowledge.search': 'hits', 'knowledge.answer': 'answer', 'chat.reply_wait': 'reply', 'chat.reply': 'chat', 'memory.search': 'memories',
  'flow.map': 'results', 'flow.subworkflow': 'result', 'flow.wait_event': 'event', 'http.request': 'response', 'tool.mcp': 'result', 'service.action': 'result', 'data.set': 'value', 'human.approval': 'note', 'flow.ai_router': 'reason', 'model.ask_typed': 'verdict', 'project.files': 'files', 'kit.tasks': 'tasks', 'board.cards': 'cards', 'board.card.create': 'made', 'board.ready': 'wave', 'git.integrate': 'merged', 'project.accept': 'checked',
};

const slug = (name: string): string => {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());
  const key = words.join('_');
  return /^[a-z]/.test(key) ? key.slice(0, 48) : '';
};

// A type's own word where its second part would read badly as a step name ("loop", "call").
const STEMS: Record<string, string> = { 'agent.loop': 'agent', 'model.call': 'model', 'flow.ai_router': 'ai_router', 'flow.wait_event': 'wait_event' };

export const stem = (type: string) => STEMS[type] ?? type.split('.')[1] ?? type;

// A saved-answer name from the step's own name; a step still called by its type's default name gets a word for what it keeps.
export function keyFor(name: string, type: string): string {
  const own = slug(name);
  const generic = !own || slug(name.replace(/\d+$/, '')) === slug(stem(type));
  return generic ? (GENERIC[type] ?? (own || 'value')) : own;
}

export function uniqueKey(def: Pick<WorkflowDefinition, 'state'>, wanted: string, except?: string): string {
  const taken = (k: string) => k in def.state && k !== except;
  if (!taken(wanted)) return wanted;
  for (let i = 2; ; i++) if (!taken(`${wanted}${i}`)) return `${wanted}${i}`;
}

export const defaultKey = (def: Pick<WorkflowDefinition, 'state'>, name: string, type: string): string => uniqueKey(def, keyFor(name, type));

const swap = (value: unknown, from: string, to: string): unknown => {
  if (typeof value === 'string') return value.replace(new RegExp(`\\bstate\\.${from}\\b`, 'g'), `state.${to}`);
  if (Array.isArray(value)) return value.map((v) => swap(v, from, to));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v, from, to)]));
  return value;
};

// Renames a saved answer in the step that keeps it and in every expression or template that reads it.
export function renameKey(def: WorkflowDefinition, node: string, from: string, to: string): WorkflowDefinition {
  const own = (n: WorkflowNode) => {
    const c = n.config as Record<string, unknown>;
    if (n.type === 'data.set' && Array.isArray(c.sets)) return { ...c, sets: c.sets.map((e: { key?: unknown }) => (e?.key === from ? { ...e, key: to } : e)) };
    const field = n.type === 'data.set' ? 'key' : 'output';
    return c[field] === from ? { ...c, [field]: to } : c;
  };
  const nodes = def.nodes.map((n) => ({ ...n, config: swap(n.id === node ? own(n) : n.config, from, to) }));
  const { [from]: kept, ...state } = def.state;
  return { ...def, nodes, edges: def.edges.map((e) => (e.when ? { ...e, when: { ...e.when, src: swap(e.when.src, from, to) as string } } : e)), state: kept ? { ...state, [to]: kept } : state };
}

// The offer after a rename: only when the answer still carries the name the old step name gave it (a number after it is the uniqueness suffix).
export function followingKey(def: Pick<WorkflowDefinition, 'state'>, oldName: string, newName: string, type: string, current: unknown): string | null {
  const was = keyFor(oldName, type);
  if (typeof current !== 'string' || !new RegExp(`^${was}\\d*$`).test(current)) return null;
  const next = uniqueKey(def, keyFor(newName, type), current);
  return next === current ? null : next;
}
