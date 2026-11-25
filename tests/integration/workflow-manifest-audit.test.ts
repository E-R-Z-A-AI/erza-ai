import { loopbackProject } from '../support/private-hosts.ts';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { draftOf, httpDefinition, publishApproved } from '../support/workflow-manifest.ts';

const VALUE = 'sk-canary-5f2c91d7a3b84e60';
const QUERY = 'queryCanary7731';
const PATH_PART = 'pathCanary4410';

let server: http.Server;
let origin = '';
beforeAll(async () => {
  server = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

describe('manifests, approvals and their audit rows carry no secret value, URL path or query, ', () => {
  it('after a publish, an approval, a run with a secret in a header and a refused step', async () => {
    const app = makeApp({ ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_VAULT_PASSPHRASE: 'test-passphrase-for-vault' });
    const rows: string[] = [];
    app.services.audit.onRecord((r) => rows.push(JSON.stringify(r)));
    try {
      expect((await app.json('/api/workflow-secrets/KEY', { method: 'PUT', body: { value: VALUE } })).status).toBe(200);
      const def = httpDefinition(`${origin}/${PATH_PART}?q=${QUERY}`, { headers: { Authorization: 'Bearer {{secret.KEY}}' } });
      const id = await draftOf(app, def);
      const published = await publishApproved(app, id);
      const started = await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: { projectId: await loopbackProject(app) } });
      await waitFor(async () => ['finished', 'failed'].includes((await app.json<{ run: RunState }>(`/api/workflow-runs/${started.body.runId}`)).body.run.status), 30_000);

      const db = await app.services.databases.store('structured');
      const manifestRows = JSON.stringify(await db.query('SELECT * FROM workflow_manifest'));
      const approvalRows = JSON.stringify(await db.query('SELECT * FROM workflow_manifest_approval'));
      expect(JSON.stringify(published.manifest)).toContain('KEY');
      const records = [manifestRows, approvalRows, JSON.stringify(published), ...rows.filter((r) => /manifest|taint|three-way|step refused|egress/.test(r))];
      expect(records.length).toBeGreaterThan(3);
      for (const text of records) for (const canary of [VALUE, QUERY, PATH_PART]) expect(text, canary).not.toContain(canary);
    } finally { await app.services.databases.close(); }
  }, 120_000);
});
