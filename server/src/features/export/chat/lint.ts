import type { WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { BundleChannels } from '../../workflows/index.ts';

export const isChatBundle = (def: WorkflowDefinition): boolean => def.nodes.find((n) => n.id === def.entry)?.type === 'trigger.chat';

const REFUSED_STEPS: Record<string, string> = {
  'http.request': 'an outbound call next to a visitor\'s text and private documents has no person to approve it',
  'human.approval': 'an approval needs a person at the client, which a chat bundle has no way to ask yet',
  'agent.persona': 'a persona step does not run in the runner; give the bot its voice with the instructions of an Answer from knowledge step',
  'flow.wait_event': 'a signed outside call into a conversation needs its own spec',
};
const MODEL_STEPS = new Set(['model.call', 'knowledge.answer', 'flow.ai_router']);
const REPLY_STEPS = new Set(['chat.reply', 'chat.reply_wait']);

interface Rule { kind: string }
const rulesOf = (n: WorkflowNode): Rule[] => ((n.config as { rules?: Rule[] } | undefined)?.rules ?? []);
const sourcesOf = (n: WorkflowNode): unknown[] | undefined => (n.config as { sources?: unknown[] } | undefined)?.sources;

// What a chat bundle may not hold, each with the reason.
export function chatRefusals(def: WorkflowDefinition): string[] {
  const out: string[] = [];
  for (const n of def.nodes) {
    if (REFUSED_STEPS[n.type]) out.push(`Step "${n.id}" cannot be in a chat bundle: ${REFUSED_STEPS[n.type]}.`);
    if (n.type === 'knowledge.answer' || n.type === 'knowledge.search') {
      const sources = sourcesOf(n);
      for (const s of sources ?? [{ kind: 'documents' }]) {
        const kind = typeof s === 'string' ? 'a source id' : (s as { kind: string }).kind;
        if (kind !== 'documents') out.push(`Step "${n.id}" reads ${kind === 'project' ? 'a whole project' : kind === 'vector' ? 'a vector store' : kind}; a chat bundle ships only documents you pick for it.`);
      }
      if ((n.config as { format?: { kind: string } }).format?.kind === 'structured') out.push(`Step "${n.id}" answers in typed fields, which the runner cannot check yet; use a text answer.`);
    }
    if (n.type === 'flow.guard' && rulesOf(n).some((r) => r.kind === 'schema')) out.push(`Step "${n.id}" has a schema rule, which the runner cannot check yet.`);
  }
  return out;
}

// Every path from a visitor's message to a model step, and from a model step to a reply, must pass through a flow.guard; what a failed guard routes to is the workflow's own fixed refusal.
export function guardGaps(def: WorkflowDefinition): string[] {
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  const find = (start: WorkflowNode, open: (from: WorkflowNode, port: string) => boolean, hit: (n: WorkflowNode) => boolean): string[] | null => {
    const seen = new Set<string>([start.id]);
    const go = (node: WorkflowNode, trail: string[]): string[] | null => {
      for (const e of def.edges) {
        if (e.from !== node.id || !open(node, e.fromPort)) continue;
        const next = byId.get(e.to);
        if (!next || seen.has(next.id)) continue;
        if (hit(next)) return [...trail, next.id];
        seen.add(next.id);
        const found = go(next, [...trail, next.id]);
        if (found) return found;
      }
      return null;
    };
    return go(start, [start.id]);
  };
  const passes = (n: WorkflowNode, _port: string) => n.type !== 'flow.guard';
  const message = (n: WorkflowNode, port: string) => passes(n, port) && (n.type !== 'chat.reply_wait' || port === 'next' || port === 'human');
  // Back from staff counts as a message: the conversation goes on with what the visitor and staff wrote.
  const back = (source: WorkflowNode) => (n: WorkflowNode, port: string) => message(n, port) && (n.id !== source.id || n.type !== 'chat.handoff' || port === 'back');
  for (const source of def.nodes.filter((n) => n.id === def.entry || n.type === 'chat.reply_wait' || n.type === 'chat.handoff')) {
    const path = find(source, back(source), (n) => MODEL_STEPS.has(n.type));
    if (path) out.push(`A visitor's message reaches a model without a guard: ${path.join(' -> ')}.`);
  }
  for (const model of def.nodes.filter((n) => MODEL_STEPS.has(n.type))) {
    const path = find(model, passes, (n) => REPLY_STEPS.has(n.type));
    if (path) out.push(`A model answer reaches the visitor without a guard: ${path.join(' -> ')}.`);
  }
  return out;
}

// A handoff speaks to the visitor and to staff in the bundle's own lines, so it needs the Telegram channel and its handoff lines.
export function handoffProblems(def: WorkflowDefinition, channels: BundleChannels | null): string[] {
  const steps = def.nodes.filter((n) => n.type === 'chat.handoff');
  if (!steps.length || channels?.telegram?.handoff) return [];
  return [`Step "${steps[0]!.id}" hands the conversation to staff, which needs the Telegram channel and its handoff lines; tick Telegram to export.`];
}
