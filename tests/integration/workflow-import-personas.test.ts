import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Persona } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowImportResponse } from '../../contracts/workflows.ts';
import { hashOf } from '../../server/src/features/export/closure.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const str = { type: 'string' };
const asker = scriptedProvider('asker', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
const blind = scriptedProvider('blind', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false } });

const definition = (steps: Record<string, unknown>[]): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { plan: { schema: str, reducer: 'last' }, review: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...steps.map((s) => ({ ...s })), { id: 'end', type: 'flow.end', config: {} }] as WorkflowDefinition['nodes'],
  edges: [['start', 'plan'], ['plan', 'review'], ['review', 'end']].map(([from, to]) => ({ from, fromPort: 'next', to, toPort: 'in' })),
});
const step = (id: string, personaId: string, more: Record<string, unknown> = {}) => ({ id, type: 'agent.persona', config: { personaId, prompt: 'go', output: id, ...more } });

const folder = (def: WorkflowDefinition) => {
  const dir = tempDir('import-personas');
  fs.writeFileSync(path.join(dir, 'workflow.json'), JSON.stringify({ schemaVersion: 1, contentHash: hashOf(def), definition: def }));
  return dir;
};
const persona = (app: ReturnType<typeof makeApp>, name: string, profileId: string, denies: string[] = []) =>
  app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, instructions: 'Do the work.', profileId, denies } }).then((r) => r.body.persona);

describe('importing a workflow whose personas this computer does not have', () => {
  const def = definition([step('plan', 'planner'), step('review', 'reviewer', { asks: ['advisor'] })]);

  it('lists each missing persona in needs with a plain message, and nothing for one it has', async () => {
    const app = makeApp({}, [asker, blind]);
    const mine = await persona(app, 'Mine', 'asker');
    const own = definition([step('plan', mine.id), step('review', 'reviewer')]);
    const r = await app.json<WorkflowImportResponse>('/api/workflow-imports', { method: 'POST', body: { path: folder(own) } });
    expect(r.status).toBe(201);
    const personas = r.body.needs.filter((n) => n.kind === 'persona');
    expect(personas).toEqual([expect.objectContaining({ service: 'reviewer', nodeId: 'review', pointer: '/nodes/2/config', label: expect.stringMatching(/needs: the persona "reviewer".*create a persona with this id, or open the step and choose one of yours/) })]);
  });

  it('names a persona asked by a step too', async () => {
    const app = makeApp({}, [asker, blind]);
    const r = await app.json<WorkflowImportResponse>('/api/workflow-imports', { method: 'POST', body: { path: folder(def) } });
    expect(r.body.needs.filter((n) => n.kind === 'persona').map((n) => n.service).sort()).toEqual(['advisor', 'planner', 'reviewer']);
  });

  it('publish refuses it with the same words, and accepts it once the persona exists', async () => {
    const app = makeApp({}, [asker, blind]);
    const flow = definition([step('plan', 'planner'), step('review', 'planner')]);
    expect(app.services.workflows.validate(flow)).toContainEqual(expect.objectContaining({ level: 'error', nodeId: 'plan', message: expect.stringMatching(/There is no persona "planner" on this computer/) }));
    const made = await persona(app, 'Planner', 'asker');
    const fixed = definition([step('plan', made.id), step('review', made.id)]);
    expect(app.services.workflows.validate(fixed).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('publish says how a persona on an agent that never asks is kept read-only', () => {
  it('warns that its step runs in a throwaway copy, and refuses it as the lead of other personas', async () => {
    const app = makeApp({}, [asker, blind]);
    const reader = await persona(app, 'Reader', 'blind', ['write', 'shell']);
    const asked = await persona(app, 'Asked', 'asker', ['write']);
    const alone = app.services.workflows.validate(definition([step('plan', reader.id), step('review', asked.id)]));
    expect(alone.filter((i) => i.level === 'error')).toEqual([]);
    expect(alone).toContainEqual(expect.objectContaining({ level: 'warning', nodeId: 'plan', message: expect.stringMatching(/throwaway copy of the project/) }));
    expect(alone.filter((i) => i.nodeId === 'review' && /copy/.test(i.message))).toEqual([]);

    const leading = app.services.workflows.validate(definition([step('plan', reader.id, { asks: [asked.id] }), step('review', asked.id)]));
    expect(leading).toContainEqual(expect.objectContaining({ level: 'error', nodeId: 'plan', message: expect.stringMatching(/works alone/) }));
  });
});
