import { describe, expect, it } from 'vitest';
import type { ManifestView } from '../../contracts/permissions.ts';
import type { Policy } from '../../server/src/features/access/index.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { NetGuard } from '../../server/src/shared/net-guard/index.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { makeApp } from '../support/app.ts';
import { httpDefinition } from '../support/workflow-manifest.ts';

const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, maxPeople: undefined, locked: [] } as unknown as Policy;

async function guard(hostsOf: (projectId: string) => string[]) {
  const manifest = await manifestOf(httpDefinition('http://nas.local:9/x'));
  const view: ManifestView = { manifest, hash: 'h', approval: { versionId: 'v1', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: false } };
  return new ManifestGuard({ runOf: async () => ({ workflowId: 'w', versionId: 'v1' }), view: async () => view, timeoutMs: 200, privateHosts: ['nas.local'], projectHosts: hostsOf });
}

describe('a private host per project', () => {
  it('is denied to a step of the project that lists it unless the step names it', async () => {
    const g = await guard((id) => (id === 'a' ? ['nas.local', 'printer.local'] : []));
    expect((await g.policy({ runId: 'r1', nodeId: 'call', projectId: 'a' }, OPEN)).egressHosts.deny).toEqual(['printer.local']);
    expect((await g.policy({ runId: 'r1', nodeId: 'call', projectId: 'b' }, OPEN)).egressHosts.deny).toEqual(['nas.local']);
    const listedOnly = await guard((id) => (id === 'c' ? ['nas.local'] : []));
    expect((await listedOnly.policy({ runId: 'r1', nodeId: 'call', projectId: 'c' }, OPEN)).egressHosts.deny).toEqual([]);
  });

  it('is reached when the project lists it, with no global setting, and never on ERZA ports', async () => {
    const reach = (hosts: string[]) => new NetGuard({ privateHosts: hosts, dnsTimeoutMs: 200, refusedPorts: [4517, 4591], resolve: async () => ['127.0.0.1'] });
    await expect(reach(['localhost']).pin(new URL('http://localhost:5173/'))).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(reach([]).pin(new URL('http://localhost:5173/'))).rejects.toThrow(/private hosts/);
    await expect(reach(['localhost']).pin(new URL('http://localhost:4517/api'))).rejects.toThrow(/ERZA's own port/);
    await expect(reach(['localhost']).pin(new URL('http://127.0.0.1:4591/'))).rejects.toThrow(/ERZA's own port/);
    await expect(reach(['example.com']).pin(new URL('http://example.com:4517/'))).rejects.toThrow(/ERZA's own port/);
  });

  it('opens just the port a host:port entry names', async () => {
    const reach = new NetGuard({ privateHosts: ['localhost:5173', '[fd00::1]:80'], dnsTimeoutMs: 200, resolve: async () => ['127.0.0.1'] });
    await expect(reach.pin(new URL('http://localhost:5173/'))).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(reach.pin(new URL('http://localhost:8080/'))).rejects.toThrow(/private hosts/);
    await expect(reach.pin(new URL('http://[fd00::1]/'))).resolves.toMatchObject({ address: 'fd00::1' });
    await expect(reach.pin(new URL('http://[fd00::1]:81/'))).rejects.toThrow(/private hosts/);
    const g = await guard((id) => (id === 'a' ? ['nas.local:9', 'printer.local:631'] : []));
    expect((await g.policy({ runId: 'r1', nodeId: 'call', projectId: 'a' }, OPEN)).egressHosts.deny).toEqual(['printer.local']);
  });

  it('is loosened only from the page, even for a phone with full remote access, and a host:port entry is kept', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0', ACC_REMOTE_HOSTS: 'box.tailnet.ts.net', ACC_REMOTE_FULL: '1' });
    const project = (await t.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Dev' } })).body.project;
    const remote = { host: 'box.tailnet.ts.net', 'tailscale-user-login': 'me@example.com' };
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body: { privateHosts: ['nas.local'] }, headers: remote })).status).toBe(403);
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const page = (privateHosts: unknown) => t.request(`/api/projects/${project.id}`, { method: 'PATCH', token: null, body: { privateHosts }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect((await page(['localhost:5173', '[fd00::1]:80'])).status).toBe(200);
    expect(t.registry.get(project.id)!.privateHosts).toEqual(['localhost:5173', '[fd00::1]:80']);
    for (const bad of ['localhost:0', 'localhost:70000', 'http://nas.local', 'nas.local/x']) expect((await page([bad])).status, bad).toBe(400);
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body: { privateHosts: [] }, headers: remote })).status).toBe(200);
  });

  it('is changed only by the page: a phone and the token file are refused, and the change is audited', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0', ACC_REMOTE_HOSTS: 'box.tailnet.ts.net' });
    const project = (await t.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Nas' } })).body.project;
    const remote = { host: 'box.tailnet.ts.net', 'tailscale-user-login': 'me@example.com' };
    const phone = await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body: { privateHosts: ['nas.local'] }, headers: remote });
    expect(phone.status).toBe(403);
    expect((await t.request(`/api/projects/${project.id}`, { method: 'PATCH', body: { privateHosts: ['nas.local'] }, token: t.token })).status).toBe(403);
    expect(t.registry.get(project.id)!.privateHosts).toBeUndefined();
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const ok = await t.request(`/api/projects/${project.id}`, { method: 'PATCH', token: null, body: { privateHosts: ['NAS.local', 'nas.local'] }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect(ok.status).toBe(200);
    expect(t.registry.get(project.id)!.privateHosts).toEqual(['nas.local']);
    expect(t.services.audit.snapshot({ area: 'approvals' }).rows.some((r) => r.action === 'private hosts changed')).toBe(true);
  });
});
