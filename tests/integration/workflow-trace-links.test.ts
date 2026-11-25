import { afterEach, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { runTrace } from '../../server/src/features/workflows/engine/trace.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const open: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });

it('keeps a step\'s tokens and the step that started a child run, and the trace nests by them', async () => {
  const databases = new DatabaseProviders({ dataDir: tempDir('trace-links'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  open.push(databases);
  const runs = new RunStore({ databases, notify: () => {} });
  const opts = { scope: PERSONAL_SCOPE, runAs: 'owner', trigger: null };
  const parent = await runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts });
  const child = await runs.create({ workflowId: 'w2', versionId: 'v', adapter: 'own', input: {}, opts: { ...opts, parentRunId: parent.id, parentNodeId: 'fan' } });
  await runs.commit(parent.id, { steps: [{ visit: 1, attempt: 1, nodeId: 'ask', state: 'done', ms: 5, costUsd: 0.01, tokens: { inputTokens: 30, outputTokens: 12 } }, { visit: 2, attempt: 1, nodeId: 'fan', state: 'waiting', ms: 1 }] });
  await runs.commit(child.id, { steps: [{ visit: 1, attempt: 1, nodeId: 'inner', state: 'done', ms: 2, costUsd: 0, tokens: { inputTokens: 5, outputTokens: 1 } }] });
  const trace = await runTrace({ runs, stepsPage: 200, depth: 3, children: 5, session: () => null }, parent.id);
  expect(trace.steps.find((s) => s.nodeId === 'ask')?.tokens).toEqual({ input: 30, output: 12 });
  expect(trace.steps.find((s) => s.nodeId === 'fan')?.tokens).toBeNull();
  expect(trace.children.map((c) => [c.runId, c.parentNodeId])).toEqual([[child.id, 'fan']]);
  expect(trace.totals.tokens).toEqual({ input: 35, output: 13 });
});
