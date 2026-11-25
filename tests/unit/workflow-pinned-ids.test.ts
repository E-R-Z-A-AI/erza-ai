import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import { attempt } from '../../server/src/features/workflows/engine/attempts.ts';
import type { RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { evaluatorFor } from '../../server/src/features/workflows/engine/conditions.ts';
import { node as persona } from '../../server/src/features/workflows/nodes/agent/persona/index.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const lang = celLanguage(2_000);
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const stepNode = (config: Record<string, unknown>): WorkflowNode => ({ id: 'p', type: 'agent.persona', config: { prompt: 'do it', output: 'out', ...config } });
const definition = (config: Record<string, unknown>): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: {}, reducer: 'last' }, who: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, stepNode(config), { id: 'end', type: 'flow.end', config: {} }], edges: [edge('start', 'p'), edge('p', 'end')],
});
const scope = { kind: 'personal', id: 'me' } as never;

describe('a persona written as a template is never run unapproved', () => {
  it('is refused when the workflow is saved or published', () => {
    const r = validateWorkflow(definition({ personaId: '{{state.who}}' }), lang);
    expect(r.issues.some((i) => i.level === 'error' && i.pointer === '/nodes/1/config/personaId')).toBe(true);
    expect(validateWorkflow(definition({ personaId: 'reviewer', asks: ['{{state.who}}'] }), lang).issues.some((i) => i.level === 'error' && i.pointer === '/nodes/1/config/asks/0')).toBe(true);
    expect(validateWorkflow(definition({ personaId: 'reviewer' }), lang).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('is refused at run time when an id resolves to anything other than what was approved', async () => {
    const node = stepNode({ personaId: '{{state.who}}' });
    const started: string[] = [];
    const bindings = { lang: {}, gate: async () => null, runtime: async (r: { personaId: string }) => { started.push(r.personaId); return { text: 'ok' }; } } as unknown as RuntimeBindings;
    const run = { id: 'r1', workflowId: 'w', versionId: 'v', scope, runAs: 'me', projectId: 'proj', input: {}, triggerKind: 'manual' } as never;
    const done = await attempt({
      runs: { commit: async () => true } as never, run, node, exec: persona.step, port: 'in', visit: 1, bindings, ctl: new AbortController(), stepTimeoutMs: 5_000,
      vars: { values: { who: 'intruder' }, frontier: [], loops: {}, joins: {}, parked: {}, visits: 0 }, graph: {} as never, evaluator: (vars) => evaluatorFor(lang, 2_000)(run, vars),
    });
    expect(started).toEqual([]);
    expect(done.error).toMatch(/other than what was approved/);
  });

  it('the manifest holds the template text, not any persona, so the guard cannot vouch for what it resolves to', async () => {
    const manifest = await manifestOf(definition({ personaId: '{{state.who}}' }));
    expect(manifest.nodes.p!.profiles).toEqual(['persona:{{state.who}}']);
    const guard = new ManifestGuard({ runOf: async () => ({ workflowId: 'w', versionId: 'v' }), view: async () => ({ manifest, hash: 'h', approval: { versionId: 'v', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: false } }), timeoutMs: 200 });
    expect(await guard.step({ kind: 'runtime', runId: 'r', nodeId: 'p', scope, projectId: null, personaId: 'intruder' })).toBeNull();
  });
});
