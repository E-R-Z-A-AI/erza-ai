import { describe, expect, it } from 'vitest';
import type { WorkflowClientsResponse, WorkflowResponse, WorkflowsResponse } from '../../contracts/workflows.ts';
import { celLanguage, SYSTEM_SCOPE, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { SAMPLE } from '../support/workflow-sample.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const OWNER = 'person:owner';
const stamp = Date.now();

async function typesOn(store: WorkflowStore) {
  const personal = await store.create(`Mine ${stamp}`, { kind: 'personal', id: `own-${stamp}` }, OWNER);
  expect(personal.workflow.scope.kind).toBe('personal');

  const acme = await store.createClient(`Acme ${stamp}`);
  expect((await store.createClient(`ACME ${stamp}`)).id).toBe(acme.id);
  const race = `Race ${stamp} ${Math.random().toString(36).slice(2)}`;
  const parallel = await Promise.all(Array.from({ length: 8 }, () => store.createClient(race)));
  expect(new Set(parallel.map((c) => c.id)).size).toBe(1);
  expect((await store.clients()).filter((c) => c.name === race)).toHaveLength(0);
  await store.create(`Raced ${stamp}`, { kind: 'client', id: parallel[0]!.id }, OWNER);
  expect((await store.clients()).filter((c) => c.name === race)).toHaveLength(1);
  const client = await store.create('Onboarding', { kind: 'client', id: acme.id }, OWNER);
  expect((await store.get(client.workflow.id)).workflow).toMatchObject({ scope: { kind: 'client', id: acme.id }, clientName: `Acme ${stamp}` });
  await expect(store.requireClient('nope')).rejects.toMatchObject({ status: 400 });
  expect((await store.clients()).map((c) => c.id)).toContain(acme.id);

  // A workflow ERZA made under the personal scope before types existed moves to the ERZA type when ERZA asks for it again.
  const id = `background-summary-${stamp}`;
  const def = { ...SAMPLE };
  await store.ensurePublished(id, 'Background summary', { kind: 'personal', id: 'owner' }, 'owner', def);
  expect((await store.get(id)).workflow.scope.kind).toBe('personal');
  await store.ensurePublished(id, 'Background summary', SYSTEM_SCOPE, 'owner', def);
  expect((await store.get(id)).workflow.scope).toEqual(SYSTEM_SCOPE);
  const listed = (await store.list()).filter((w) => [personal.workflow.id, client.workflow.id, id].includes(w.id));
  expect(listed.map((w) => w.scope.kind).sort()).toEqual(['client', 'personal', 'system']);
}

describe('workflow types', () => {
  it('creates personal and client workflows over HTTP, refuses an ERZA one, and lists every type with the client name', async () => {
    const app = makeApp();
    try {
      const mine = await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Mine' } });
      expect(mine.body.workflow.scope.kind).toBe('personal');
      const made = await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'For Acme', type: 'client', clientName: 'Acme' } });
      expect(made.status).toBe(201);
      expect(made.body.workflow).toMatchObject({ scope: { kind: 'client' }, clientName: 'Acme' });
      const again = await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Second', type: 'client', clientId: made.body.workflow.scope.id } });
      expect(again.body.workflow.scope.id).toBe(made.body.workflow.scope.id);
      const id = made.body.workflow.id;
      expect((await publishOk(app, id)).status).toBe(200);
      expect((await app.json(`/api/workflows/${id}/runs`, { method: 'POST', body: {} })).status).toBeLessThan(300);
      expect((await app.json<WorkflowClientsResponse>('/api/workflow-clients')).body.clients).toEqual([{ id: made.body.workflow.scope.id, name: 'Acme' }]);
      expect((await app.json('/api/workflows', { method: 'POST', body: { name: 'X', type: 'client' } })).status).toBe(400);
      expect((await app.json('/api/workflows', { method: 'POST', body: { name: 'X', type: 'system' } })).status).toBe(400);
      expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows.map((w) => w.scope.kind).sort()).toEqual(['client', 'client', 'personal']);
      const sys = await app.services.workflows.ensurePublished(`system-${stamp}`, 'System one', SYSTEM_SCOPE, 'owner', SAMPLE);
      const draft = (await app.json<WorkflowResponse>(`/api/workflows/${sys}`)).body.draft;
      expect((await app.json(`/api/workflows/${sys}/draft`, { method: 'PUT', body: { revision: draft.revision, definition: draft.definition } })).status).toBe(403);
      expect((await app.json(`/api/workflows/${sys}/publish`, { method: 'POST' })).status).toBe(403);
      expect((await app.json(`/api/workflows/${sys}/rollback`, { method: 'POST', body: { versionId: 'x' } })).status).toBe(403);
      expect((await app.json(`/api/workflows/${sys}/runs`, { method: 'POST', body: {} })).status).toBeLessThan(300);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('keeps types in the store and moves an earlier ERZA workflow out of the personal scope', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('wf-types'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    try { await typesOn(new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} })); } finally { await databases.close(); }
  }, 60_000);
});

const server = process.env.ACC_TEST_POSTGRES_URL;
describe.skipIf(!server)('workflow types on Postgres', () => {
  it('keeps the same rules', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('wf-types-pg'), databaseUrl: server!, databaseMaxConnections: 2 });
    try { await typesOn(new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} })); } finally { await databases.close(); }
  }, 60_000);
});
