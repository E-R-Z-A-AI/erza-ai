import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WorkflowResponse } from '../../contracts/workflows.ts';
import { OwnerAuthoriser } from '../../server/src/features/access/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { draftOf, httpDefinition, publish, publishApproved, quietDefinition, saveDefinition } from '../support/workflow-manifest.ts';

const approve = (app: TestApp, id: string, versionId: string, manifestHash: unknown) => app.json<Record<string, unknown>>(`/api/workflows/${id}/versions/${versionId}/approve`, { method: 'POST', body: { manifestHash } });
const live = async (app: TestApp, id: string) => (await app.json<WorkflowResponse>(`/api/workflows/${id}`)).body.workflow.publishedVersionId;

describe('publishing shows and checks the permission manifest', () => {
  it('goes live at once when it reaches nothing, and keeps the old version live while a wider one waits', async () => {
    const app = makeApp();
    const audits: string[] = [];
    app.services.audit.onRecord((r) => audits.push(r.action));
    try {
      const id = await draftOf(app, quietDefinition());
      const first = await publish(app, id);
      expect(first.body).toMatchObject({ approval: 'granted', diff: { widened: [] } });
      expect(await live(app, id)).toBe(first.body.version.id);

      await saveDefinition(app, id, httpDefinition('https://a.example.com/x'));
      const wider = await publish(app, id);
      expect(wider.body.approval).toBe('required');
      expect(wider.body.diff.widened).toContain('hosts');
      expect(wider.body.manifest.hosts).toEqual(['a.example.com']);
      expect(await live(app, id)).toBe(first.body.version.id);
      expect(audits).toContain('manifest approval required');

      expect((await publish(app, id)).body.version.id).toBe(wider.body.version.id);
      expect(await live(app, id)).toBe(first.body.version.id);

      expect((await approve(app, id, wider.body.version.id, 'not-the-hash')).status).toBe(409);
      expect((await approve(app, id, wider.body.version.id, undefined)).status).toBe(400);
      expect(await live(app, id)).toBe(first.body.version.id);
      expect((await approve(app, id, wider.body.version.id, wider.body.manifestHash)).status).toBe(200);
      expect(await live(app, id)).toBe(wider.body.version.id);
      expect(audits).toContain('manifest approved');
    } finally { await app.services.databases.close(); }
  });

  it('a version that adds nothing beyond the approved one goes live without asking', async () => {
    const app = makeApp();
    try {
      const id = await draftOf(app, httpDefinition('https://a.example.com/x'));
      await publishApproved(app, id);
      await saveDefinition(app, id, httpDefinition('https://a.example.com/other'));
      expect((await publish(app, id)).body).toMatchObject({ approval: 'granted', diff: { widened: [] } });
      await saveDefinition(app, id, httpDefinition('https://b.example.com/x'));
      expect((await publish(app, id)).body.diff.added.hosts).toEqual(['b.example.com']);
    } finally { await app.services.databases.close(); }
  });

  it('shows the manifest of the draft against the approved baseline, and of a stored version', async () => {
    const app = makeApp();
    try {
      const id = await draftOf(app, httpDefinition('https://a.example.com/x', { headers: { Authorization: '{{secret.KEY}}' } }));
      const draft = await app.json<{ manifest: { hosts: string[]; secrets: string[] }; diff: { widened: string[] }; hash: string }>(`/api/workflows/${id}/manifest`);
      expect(draft.body.manifest).toMatchObject({ hosts: ['a.example.com'], secrets: ['KEY'] });
      expect(draft.body.diff.widened).toEqual(expect.arrayContaining(['hosts', 'secrets']));
      const r = await publishApproved(app, id);
      expect(r.manifestHash).toBe(draft.body.hash);
      const stored = await app.json<{ hash: string; approval: { approvedBy: string } | null }>(`/api/workflows/${id}/versions/${r.version.id}/manifest`);
      expect(stored.body.hash).toBe(r.manifestHash);
      expect(stored.body.approval?.approvedBy).toMatch(/^person:/);
    } finally { await app.services.databases.close(); }
  });

  it('refuses a rollback to a version that was never approved, with the difference', async () => {
    const app = makeApp();
    try {
      const id = await draftOf(app, httpDefinition('https://a.example.com/x'));
      await publishApproved(app, id);
      await saveDefinition(app, id, httpDefinition('https://b.example.com/x'));
      const pending = await publish(app, id);
      const refused = await app.json<{ code: string; diff: { widened: string[] } }>(`/api/workflows/${id}/rollback`, { method: 'POST', body: { versionId: pending.body.version.id } });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('manifest-approval-required');
      expect(refused.body.diff.widened).toContain('hosts');
      await approve(app, id, pending.body.version.id, pending.body.manifestHash);
      expect(await live(app, id)).toBe(pending.body.version.id);
    } finally { await app.services.databases.close(); }
  });

  it('only a person may approve, and no MCP tool reaches the route', () => {
    const authoriser = new OwnerAuthoriser();
    for (const kind of ['agent', 'apikey', 'app'] as const) expect(authoriser.can({ id: 'x', kind, instance: 'local' }, 'workflows.approve').allow, kind).toBe(false);
    expect(authoriser.can({ id: 'me', kind: 'person', instance: 'local' }, 'workflows.approve').allow).toBe(true);
    const dir = path.join(import.meta.dirname, '..', '..', 'mcp-server');
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.ts'))) expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).not.toMatch(/workflows\/.*approve|workflows\.approve/);
  });
});
