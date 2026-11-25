import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { cel, edge, flowDef, model, set, state } from '../../tests/support/dynamic-world.ts';

const any = { schema: {}, reducer: 'last' as const };
const post = (id: string, output: string) => ({ id, type: 'http.request', config: { method: 'POST', url: 'http://stub.invalid/effect', body: 'x', output } });
const seq = (ids: string[]) => [edge('start', ids[0]), ...ids.map((id, i) => edge(id, ids[i + 1] ?? 'end'))];

export const FLOWS: Record<string, WorkflowDefinition> = {
  'f-http': flowDef([set('a', 'a', '1'), post('p1', 'r1'), set('b', 'b', '2'), post('p2', 'r2')], seq(['a', 'p1', 'b', 'p2']), { a: any, b: any, r1: any, r2: any }),
  'f-model': flowDef([model('m1', 'o1'), model('m2', 'o2'), model('m3', 'o3')], seq(['m1', 'm2', 'm3']), state('o1', 'o2', 'o3')),
  'f-leaf': flowDef([set('one', 'out', 'inputs.item'), model('m', 'o')], seq(['one', 'm']), state('out', 'o')),
  'f-map': flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[1,2,3,4,5,6]'), workflowId: 'f-leaf', output: 'results', concurrency: 3 } }], seq(['fan']), { results: any }),
  'f-approve': flowDef([set('a', 'a', '1'), { id: 'ask', type: 'human.approval', config: { message: 'go?' } }, post('p', 'r')], [edge('start', 'a'), edge('a', 'ask'), edge('ask', 'p', 'approved'), edge('ask', 'end', 'rejected'), edge('p', 'end')], { a: any, r: any }),
  'f-retry': flowDef([{ ...model('rm', 'o'), retry: { max: 2, backoffMs: 300, onlyIdempotent: true } }, post('p', 'r')], seq(['rm', 'p']), { o: any, r: any }),
  'f-wait': flowDef([set('a', 'a', '1'), { id: 'wt', type: 'flow.wait', config: { duration: { amount: 1, unit: 'seconds' } } }, post('p', 'r')], seq(['a', 'wt', 'p']), { a: any, r: any }),
  'f-sub': flowDef([{ id: 'call', type: 'flow.subworkflow', config: { workflowId: 'f-http', output: 'r' } }, post('p', 'r2')], seq(['call', 'p']), { r: any, r2: any }),
};
export const TOP = ['f-http', 'f-model', 'f-map', 'f-approve', 'f-retry', 'f-wait', 'f-sub'];

