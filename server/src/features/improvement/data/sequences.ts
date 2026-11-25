import type { SessionRecord } from '../../../../../contracts/api.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';

export interface SequenceRules { improvementSequenceSteps: number; improvementSequenceSessions: number; improvementSequenceScan: number }
export interface Repeated { tools: string[]; sessions: SessionRecord[] }

const TOOL_CHARS = 64;

// The tools a chat called, in order, with a run of the same tool counted once.
export function toolsOf(r: SessionRecord): string[] {
  const out: string[] = [];
  for (const e of r.events) {
    if (e.kind !== 'tool' || e.phase !== 'call') continue;
    const name = e.name.replace(/[^\w:.-]/g, '').slice(0, TOOL_CHARS);
    if (name && out.at(-1) !== name) out.push(name);
  }
  return out;
}

// Chats the person drove by hand: no workflow step, no schedule.
const manual = (r: SessionRecord) => r.origin !== 'workflow' && !r.unattended;

// The same tools in the same order in enough of the latest chats; the one seen in most chats wins.
export function repeatedSequence(records: readonly SessionRecord[], rules: SequenceRules): Repeated | null {
  const latest = records.filter(manual).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, rules.improvementSequenceScan);
  const seenIn = new Map<string, SessionRecord[]>();
  for (const r of latest) {
    const tools = toolsOf(r);
    const keys = new Set<string>();
    for (let i = 0; i + rules.improvementSequenceSteps <= tools.length; i++) keys.add(tools.slice(i, i + rules.improvementSequenceSteps).join(' > '));
    for (const k of keys) seenIn.set(k, [...(seenIn.get(k) ?? []), r]);
  }
  const best = [...seenIn].filter(([, s]) => s.length >= rules.improvementSequenceSessions).sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))[0];
  return best ? { tools: best[0].split(' > '), sessions: best[1] } : null;
}

export function sequenceDraft(tools: readonly string[], personaId: string): WorkflowDefinition {
  const prompt = `Do the task in inputs.task the way it was done by hand in earlier chats: ${tools.join(', then ')}. Say what you did.`;
  return {
    schemaVersion: 1,
    inputs: { type: 'object', properties: { task: { type: 'string' } } },
    outputs: { type: 'object', properties: {} },
    state: { result: { schema: { type: 'string' }, reducer: 'last' } },
    entry: 'start',
    nodes: [
      { id: 'start', type: 'trigger.manual', config: {} },
      { id: 'work', type: 'agent.persona', config: { personaId, prompt, output: 'result' } },
      { id: 'end', type: 'flow.end', config: {} },
    ],
    edges: [{ from: 'start', fromPort: 'next', to: 'work', toPort: 'in' }, { from: 'work', fromPort: 'next', to: 'end', toPort: 'in' }],
  };
}
