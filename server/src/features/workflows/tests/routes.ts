import { Hono } from 'hono';
import { testCasesSchema, type WorkflowTestRunResponse, type WorkflowTestsResponse } from '../../../../../contracts/workflow-tests.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { WorkflowStore } from '../store.ts';
import type { PublishGate } from './gate.ts';
import { tally } from './runner.ts';
import type { WorkflowTestStore } from './store.ts';

export function workflowTestRoutes({ store, tests, gate, maxCases, audit = () => {} }: { store: WorkflowStore; tests: WorkflowTestStore; gate: PublishGate; maxCases: number; audit?: Audit }): Hono {
  const app = new Hono();
  const schema = testCasesSchema(maxCases);
  app.get('/api/workflows/:wid/tests', async (c) => {
    await store.get(c.req.param('wid'));
    return c.json({ cases: await tests.cases(c.req.param('wid')), max: maxCases } satisfies WorkflowTestsResponse);
  });
  app.put('/api/workflows/:wid/tests', async (c) => {
    const { workflow } = await store.get(c.req.param('wid'));
    if (workflow.scope.kind === 'system') throw new HttpError('ERZA runs this workflow itself, so it cannot be changed. Make a copy and change that.', 403, 'workflow-system');
    const parsed = schema.safeParse((await readBody(c)).cases);
    if (!parsed.success) throw new HttpError(`cases: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'cases'} ${i.message}`).join('; ')}`);
    await tests.save(workflow.id, parsed.data);
    audit({ actor: 'person', area: 'workflows', action: 'workflow tests changed', detail: `${workflow.id}: ${parsed.data.length} cases`, outcome: 'saved' });
    return c.json({ cases: parsed.data, max: maxCases } satisfies WorkflowTestsResponse);
  });
  app.post('/api/workflows/:wid/tests/run', async (c) => {
    const { draft } = await store.get(c.req.param('wid'));
    const { definition } = store.check(draft.definition);
    if (!definition) throw new HttpError('Fix the errors in the draft first; a test runs the draft as it is.', 409, 'workflow-invalid');
    const results = await gate.run(c.req.param('wid'), definition);
    return c.json({ results, ...tally(results) } satisfies WorkflowTestRunResponse);
  });
  return app;
}
