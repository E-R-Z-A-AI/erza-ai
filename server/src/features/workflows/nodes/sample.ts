import type { WorkflowDefinition, WorkflowEdge, WorkflowNode } from '../../../../../contracts/workflows.ts';

export const cel = (src: string) => ({ lang: 'cel' as const, src });
export const edge = (from: string, to: string, fromPort = 'next', toPort = 'in'): WorkflowEdge => ({ from, fromPort, to, toPort });
export const text = (reducer: 'last' | 'append' = 'last') => ({ schema: { type: 'string' }, reducer });
export const anything = { schema: {}, reducer: 'last' as const };

export function around(nodes: WorkflowNode[], edges: WorkflowEdge[], state: WorkflowDefinition['state'] = {}, entry: WorkflowNode = { id: 'start', type: 'trigger.manual', config: {} }): WorkflowDefinition {
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: entry.id,
    nodes: [entry, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges,
  };
}

export const straight = (node: WorkflowNode, state: WorkflowDefinition['state'] = {}, entry?: WorkflowNode) => around([node], [edge(entry?.id ?? 'start', node.id), edge(node.id, 'end')], state, entry);
export const triggered = (entry: WorkflowNode, state: WorkflowDefinition['state'] = {}) => around([], [edge(entry.id, 'end')], state, entry);

export function selfCalling(call: WorkflowNode, state: WorkflowDefinition['state']): WorkflowDefinition {
  const gate: WorkflowNode = { id: 'gate', type: 'flow.router', config: { cases: ['leaf'] } };
  return around([gate, call], [
    edge('start', 'gate'), { ...edge('gate', 'end', 'leaf'), when: cel('inputs.leaf == true') }, edge('gate', call.id, 'default'), edge(call.id, 'end'),
  ], state);
}
