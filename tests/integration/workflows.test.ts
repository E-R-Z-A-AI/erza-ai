import { describe, expect, it } from 'vitest';
import type { WorkflowPublishResponse, WorkflowResponse, WorkflowsResponse, WorkflowVersionsResponse } from '../../contracts/workflows.ts';
import { celLanguage, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { SAMPLE } from '../support/workflow-sample.ts';

describe('workflows over HTTP', () => {
  it('saves drafts by revision, refuses a stale save, publishes checked versions that never change, and rolls back by pointer', async () => {
    const app = makeApp({}, ['writer', 'reviewer'].map((id) => scriptedProvider(id, async () => {})));
    const events: string[] = [];
    app.services.events.on((e) => { if (e.name === 'workflow-published') events.push(e.versionId); });
    try {
      const persona = async (name: string) => (await app.json<{ persona: { id: string } }>('/api/personas', { method: 'POST', body: { name, instructions: 'Do it.', profileId: name.toLowerCase() } })).body.persona.id;
      const [writerId, reviewerId] = [await persona('Writer'), await persona('Reviewer')];
      const sample = structuredClone(SAMPLE);
      for (const n of sample.nodes) if (n.type === 'agent.persona') (n.config as { personaId: string }).personaId = n.id === 'write' ? writerId : reviewerId;
      expect((await app.json<WorkflowsResponse>('/api/workflows')).body.workflows).toEqual([]);
      expect(app.services.databases.exists()).toBe(false);

      const created = await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Release notes' } });
      expect(created.status).toBe(201);
      const id = created.body.workflow.id;
      expect(created.body.draft.revision).toBe(1);
      expect(created.body.issues).toEqual([]);

      const save = (revision: number, definition: unknown) => app.json<WorkflowResponse & { error?: string }>(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision, definition, layout: { nodes: { start: { x: 0, y: 0 } } } } });
      const first = await save(1, sample);
      expect(first.status).toBe(200);
      expect(first.body.draft.revision).toBe(2);
      // AC-4: a second save based on the same revision is refused, and the first one stands.
      const stale = await save(1, { ...sample, entry: 'write' });
      expect(stale.status).toBe(409);
      expect((await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body.draft.definition).toEqual(sample);

      // AC-6: errors refuse the publish, with the issues; a draft may be invalid meanwhile.
      const broken = { ...sample, edges: sample.edges.filter((e) => e.from !== 'done') };
      expect((await save(2, broken)).body.issues.some((i) => i.level === 'error')).toBe(true);
      const refused = await app.json<{ error: string; code: string; issues: { nodeId?: string }[] }>(`/api/workflows/${id}/publish`, { method: 'POST' });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('workflow-invalid');
      expect(refused.body.error).toMatch(/^The draft has 2 errors: .+; .+\. Fix them before publishing\.$/);
      expect(refused.body.issues.map((i) => i.nodeId).sort()).toEqual(['done', 'review']);

      const warned = { ...sample, state: { ...sample.state, unused: { schema: { type: 'string' }, reducer: 'last' } } };
      await save(3, warned);
      const v1 = await app.json<WorkflowPublishResponse>(`/api/workflows/${id}/publish`, { method: 'POST' });
      expect(v1.status).toBe(200);
      expect(v1.body.version.number).toBe(1);
      expect(v1.body.issues.every((i) => i.level === 'warning')).toBe(true);
      expect(v1.body.issues.map((i) => i.pointer)).toEqual(['/nodes/1', '/nodes/3', '/state/unused']);
      expect(v1.body.approval).toBe('required');
      expect((await app.json(`/api/workflows/${id}/versions/${v1.body.version.id}/approve`, { method: 'POST', body: { manifestHash: v1.body.manifestHash } })).status).toBe(200);
      expect((await app.json<WorkflowPublishResponse>(`/api/workflows/${id}/publish`, { method: 'POST' })).body.version.id).toBe(v1.body.version.id);

      await save(4, sample);
      const v2 = (await app.json<WorkflowPublishResponse>(`/api/workflows/${id}/publish`, { method: 'POST' })).body.version;
      expect(v2.number).toBe(2);
      expect(v2.contentHash).not.toBe(v1.body.version.contentHash);

      // AC-7: a version is insert-only, even to a direct update.
      const db = await app.services.databases.store('structured');
      await db.run("UPDATE workflow_version SET definition = '{}'::jsonb, content_hash = 'x' WHERE id = $1", [v1.body.version.id]);
      const kept = (await app.json<{ version: { definition: unknown; contentHash: string } }>(`/api/workflows/${id}/versions/${v1.body.version.id}`)).body.version;
      expect(kept.contentHash).toBe(v1.body.version.contentHash);
      expect(kept.definition).toEqual(warned);

      const rolled = await app.json<{ workflow: { publishedVersionId: string } }>(`/api/workflows/${id}/rollback`, { method: 'POST', body: { versionId: v1.body.version.id } });
      expect(rolled.body.workflow.publishedVersionId).toBe(v1.body.version.id);
      expect((await app.json<WorkflowVersionsResponse>(`/api/workflows/${id}/versions`)).body.versions.map((v) => v.number)).toEqual([2, 1]);
      expect(events).toEqual([v1.body.version.id, v1.body.version.id, v2.id, v1.body.version.id]);
      const palette = (await app.json<{ nodes: { type: string }[] }>('/api/workflow-nodes')).body.nodes.map((n) => n.type);
      expect(palette).toHaveLength(51);
      expect(palette).toEqual(expect.arrayContaining(['project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.card', 'board.ready', 'git.integrate', 'project.accept']));
      expect(palette.filter((t) => t.startsWith('file.'))).toEqual([]);
    } finally { await app.services.databases.close(); }
  }, 120_000);
});

const server = process.env.ACC_TEST_POSTGRES_URL;
describe.skipIf(!server)('the workflow store on Postgres', () => {
  it('keeps the same rules: a stale save is refused and a version never changes', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('wf-pg'), databaseUrl: server!, databaseMaxConnections: 2 });
    try {
      const store = new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} });
      const { workflow } = await store.create('pg flow', { kind: 'personal', id: `pg-${Date.now()}` }, 'person:owner');
      await store.saveDraft(workflow.id, 1, SAMPLE, null);
      await expect(store.saveDraft(workflow.id, 1, SAMPLE, null)).rejects.toMatchObject({ status: 409 });
      const { version } = await store.publish(workflow.id, 'person:owner');
      const db = await databases.store('structured');
      await db.run("UPDATE workflow_version SET content_hash = 'x' WHERE id = $1", [version.id]);
      expect((await store.version(workflow.id, version.id)).contentHash).toBe(version.contentHash);
    } finally { await databases.close(); }
  }, 60_000);

  it('publishes the same draft twice at once without a clash, as one version', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('wf-pg-race'), databaseUrl: server!, databaseMaxConnections: 10 });
    try {
      const store = new WorkflowStore({ databases, lang: celLanguage(2_000), nameChars: 120, published: () => {} });
      const { workflow } = await store.create('pg race', { kind: 'personal', id: `pg-race-${Date.now()}` }, 'person:owner');
      await store.saveDraft(workflow.id, 1, SAMPLE, null);
      const all = await Promise.all(Array.from({ length: 10 }, () => store.publish(workflow.id, 'person:owner')));
      expect(new Set(all.map((r) => r.version.id)).size).toBe(1);
      expect((await store.versions(workflow.id)).map((v) => v.number)).toEqual([1]);
    } finally { await databases.close(); }
  }, 60_000);
});
