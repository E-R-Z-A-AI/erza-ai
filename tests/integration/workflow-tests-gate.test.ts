import { describe, expect, it } from 'vitest';
import type { TestCase } from '../../contracts/workflow-tests.ts';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const def: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { doubled: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'dbl', type: 'data.set', config: { key: 'doubled', value: { lang: 'cel', src: 'inputs.n * 2' } } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'dbl', toPort: 'in' }, { from: 'dbl', fromPort: 'next', to: 'end', toPort: 'in' }],
};
const kase = (id: string, n: number, want: number): TestCase => ({ id, name: `doubles ${n}`, input: { n }, expect: { checks: [{ kind: 'equals', key: 'doubled', value: want }] } });

async function draft(app: TestApp): Promise<string> {
  const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Gated' } })).body;
  await app.json(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: def } });
  return made.workflow.id;
}

describe('the publish gate', () => {
  it('publishes a workflow without tests as before', async () => {
    const app = makeApp();
    try {
      const id = await draft(app);
      expect((await publishOk(app, id)).status).toBe(200);
    } finally { await app.services.databases.close(); }
  });

  it('refuses to publish a draft that changed after the tests ran', async () => {
    const app = makeApp();
    try {
      const id = await draft(app);
      const w = (await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body.workflow;
      const gate = (await import('../../server/src/features/workflows/store.ts')).definitionHash;
      await expect(app.services.workflows.publish(id, 'person:owner', [], gate({ other: 1 }))).rejects.toMatchObject({ code: 'workflow-changed' });
      expect(w.publishedVersionId).toBeNull();
    } finally { await app.services.databases.close(); }
  });

  it('runs the tests first: refuses on a failing case, allows when they pass, and an audited confirm overrides', async () => {
    const app = makeApp();
    try {
      const id = await draft(app);
      const save = (cases: TestCase[]) => app.json(`/api/workflows/${id}/tests`, { method: 'PUT', body: { cases } });
      expect((await save([kase('a', 2, 4), kase('b', 3, 7)])).status).toBe(200);

      const refused = await app.json<{ code: string; error: string; failures: { id: string; reason: string }[] }>(`/api/workflows/${id}/publish`, { method: 'POST' });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('workflow-tests-failed');
      expect(refused.body.failures).toEqual([expect.objectContaining({ id: 'b', reason: expect.stringContaining('is 6, expected 7') })]);
      expect((await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body.workflow.publishedVersionId).toBeNull();

      const run = await app.json<{ passed: number; failed: number }>(`/api/workflows/${id}/tests/run`, { method: 'POST' });
      expect(run.body).toMatchObject({ passed: 1, failed: 1 });

      const over = await app.json(`/api/workflows/${id}/publish`, { method: 'POST', body: { confirmTests: true } });
      expect(over.status).toBe(200);
      const audit = await app.json<{ rows: { action: string; area: string }[] }>('/api/audit');
      expect(audit.body.rows.some((r) => r.area === 'workflows' && r.action === 'published over failing tests')).toBe(true);
      expect(audit.body.rows.some((r) => r.area === 'workflows' && r.action === 'workflow tests changed')).toBe(true);

      await save([kase('a', 2, 4), { ...kase('b', 3, 7), live: true }]);
      expect((await publishOk(app, id)).status).toBe(200);
    } finally { await app.services.databases.close(); }
  });

  it('refuses more cases than the configured maximum', async () => {
    const app = makeApp({ ACC_WORKFLOW_TEST_MAX_CASES: '1' });
    try {
      const id = await draft(app);
      expect((await app.json(`/api/workflows/${id}/tests`, { method: 'PUT', body: { cases: [kase('a', 1, 2), kase('b', 2, 4)] } })).status).toBe(400);
    } finally { await app.services.databases.close(); }
  });
});
