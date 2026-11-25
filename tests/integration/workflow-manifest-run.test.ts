import { loopbackProject } from '../support/private-hosts.ts';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionManifest } from '../../contracts/permissions.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { draftOf, httpDefinition, publishApproved } from '../support/workflow-manifest.ts';

let server: http.Server;
let origin = '';
beforeAll(async () => {
  server = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

async function ended(app: TestApp, workflowId: string): Promise<RunState> {
  const started = await app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { projectId: await loopbackProject(app) } });
  const run = () => app.json<{ run: RunState }>(`/api/workflow-runs/${started.body.runId}`).then((r) => r.body.run);
  return waitFor(async () => { const r = await run(); return ['finished', 'failed'].includes(r.status) ? r : null; }, 30_000);
}

async function liveVersion(app: TestApp, workflowId: string): Promise<string> {
  return (await app.json<{ workflow: { publishedVersionId: string } }>(`/api/workflows/${workflowId}`)).body.workflow.publishedVersionId;
}

describe('a step is checked against the manifest of its version while it runs', () => {
  it('refuses a step that tries a host outside its stored manifest, with the run failing clearly', async () => {
    const app = makeApp({ ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' });
    try {
      const id = await draftOf(app, httpDefinition(`${origin}/page`));
      await publishApproved(app, id);

      const db = await app.services.databases.store('structured');
      const versionId = await liveVersion(app, id);
      const row = (await db.query<{ manifest: PermissionManifest | string; hash: string }>('SELECT manifest, hash FROM workflow_manifest WHERE version_id = $1', [versionId]))[0]!;
      const forged: PermissionManifest = { ...(typeof row.manifest === 'string' ? JSON.parse(row.manifest) : row.manifest) };
      forged.nodes = { ...forged.nodes, call: { ...forged.nodes.call!, hosts: [] } };
      await db.run('DELETE FROM workflow_manifest WHERE version_id = $1', [versionId]);
      await db.run('INSERT INTO workflow_manifest (version_id, workflow_id, hash, manifest, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)', [versionId, id, 'forged', JSON.stringify(forged), 'now']);
      await db.run("INSERT INTO workflow_manifest_approval (version_id, workflow_id, hash, approved_by, approved_at, widened, three_way_off) VALUES ($1, $2, 'forged', 'test', 'now', '[]'::jsonb, FALSE)", [versionId, id]);

      const refused = await ended(app, id);
      expect(refused.status).toBe('failed');
      expect(JSON.stringify(refused)).toMatch(/Policy (allows only no host|denies 127.0.0.1)/);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('a version with no approval row runs no step when the backfill is off; the failure says so and the refusal is audited', async () => {
    const app = makeApp({ ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_WORKFLOW_MANIFEST_BACKFILL: '0' });
    const audits: string[] = [];
    app.services.audit.onRecord((r) => audits.push(`${r.action}|${r.detail}`));
    try {
      const id = await draftOf(app, httpDefinition(`${origin}/page`));
      await publishApproved(app, id);
      const db = await app.services.databases.store('structured');
      await db.run('DELETE FROM workflow_manifest_approval WHERE workflow_id = $1', [id]);
      const run = await ended(app, id);
      expect(run.status).toBe('failed');
      expect(JSON.stringify(run)).toMatch(/never approved/);
      expect(audits.some((a) => a.startsWith('step refused by manifest|'))).toBe(true);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('migration: a live version with no manifest gets one on first read and is approved by migration; nothing running stops', async () => {
    const app = makeApp({ ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' });
    try {
      const id = await draftOf(app, httpDefinition(`${origin}/page`));
      await publishApproved(app, id);
      const db = await app.services.databases.store('structured');
      await db.run('DELETE FROM workflow_manifest_approval WHERE workflow_id = $1', [id]);
      await db.run('DELETE FROM workflow_manifest WHERE workflow_id = $1', [id]);
      expect((await ended(app, id)).status).toBe('finished');
      const approval = (await db.query<{ approved_by: string }>('SELECT approved_by FROM workflow_manifest_approval WHERE workflow_id = $1', [id]))[0];
      expect(approval?.approved_by).toBe('migration');
    } finally { await app.services.databases.close(); }
  }, 120_000);
});
