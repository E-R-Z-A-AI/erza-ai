import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../contracts/workflows.ts';
import { set } from './workflow-support.ts';

const str = { type: 'string' };
const link = (from: string, to: string, fromPort = 'next', toPort = 'in', when?: string): WorkflowEdge => ({ from, fromPort, to, toPort, ...(when ? { when: { lang: 'cel' as const, src: when } } : {}) });
const state = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, { schema: str, reducer: 'last' as const }]));
const base = { schemaVersion: 1 as const, inputs: { type: 'object' as const, properties: {} }, outputs: { type: 'object' as const, properties: {} } };

export const TRIAGE: WorkflowDefinition = {
  ...base,
  state: state(['kind', 'bill', 'bug', 'feat', 'refund', 'decline', 'tick', 'summary']),
  entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    set('classify', 'kind', '"billing"'),
    { id: 'route', type: 'flow.router', config: { cases: ['billing', 'bug', 'feature'] } },
    set('billing_note', 'bill', '"b"'),
    { id: 'approve', type: 'human.approval', config: { message: 'Approve the refund?' } },
    set('refund', 'refund', '"yes"'),
    set('decline', 'decline', '"no"'),
    set('bug_triage', 'bug', '"b"'),
    { id: 'retries', type: 'flow.loop', config: { max: 3 } },
    set('tick', 'tick', '"x"'),
    set('feature_note', 'feat', '"f"'),
    { id: 'board', type: 'board.card', config: { card: 'triage-card', status: 'todo' } },
    { id: 'join', type: 'flow.join', config: { wait: 'any' } },
    { id: 'notify_team', type: 'notify', config: { message: { lang: 'cel', src: '"done"' } } },
    set('summary', 'summary', '"s"'),
    { id: 'end', type: 'flow.end', config: {} },
  ] as WorkflowNode[],
  edges: [
    link('start', 'classify'), link('classify', 'route'),
    link('route', 'billing_note', 'billing', 'in', 'contains(lower(state.kind), "billing") || contains(lower(state.kind), "refund")'),
    link('route', 'bug_triage', 'bug', 'in', 'contains(lower(state.kind), "bug") || contains(lower(state.kind), "crash")'),
    link('route', 'feature_note', 'feature', 'in', 'contains(lower(state.kind), "feature")'),
    link('route', 'board', 'default'),
    link('billing_note', 'approve'), link('approve', 'refund', 'approved'), link('approve', 'decline', 'rejected'),
    link('bug_triage', 'retries'), link('retries', 'tick', 'body'), link('tick', 'retries', 'next', 'again'), link('retries', 'join', 'done'),
    link('refund', 'join'), link('decline', 'join'), link('feature_note', 'join'), link('board', 'join'),
    link('join', 'notify_team'), link('notify_team', 'summary'), link('summary', 'end'),
  ],
};

export function bulk(n: number): WorkflowDefinition {
  const ids = Array.from({ length: n }, (_, i) => `s${i}`);
  const nodes = [{ id: 'start', type: 'trigger.manual', config: {} }, ...ids.map((id, i) => set(id, `k${i}`, '"x"')), { id: 'end', type: 'flow.end', config: {} }] as WorkflowNode[];
  const edges = ids.map((id, i) => link(i < 2 ? (i === 0 ? 'start' : 's0') : `s${Math.floor((i - 1) / 2)}`, id)).concat(link(ids[n - 1], 'end'));
  return { ...base, state: state(ids.map((_, i) => `k${i}`)), entry: 'start', nodes, edges };
}
