import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MemoryResponse, Project } from '../../contracts/api.ts';
import { CLI_ALLOWED } from '../../server/src/shared/remote.ts';
import { makeApp } from '../support/app.ts';

const off = () => makeApp({ ACC_CLI_FULL: '0' });
const call = (t: ReturnType<typeof makeApp>, method: string, path: string, body: unknown = {}) =>
  t.request(path, { method, body: ['GET', 'HEAD'].includes(method) ? undefined : body, token: t.token });
const browser = async (t: ReturnType<typeof makeApp>) => (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;

describe('the token file is the command line credential only', () => {
  const p = '/api/projects/p1';
  const refused: [string, string, unknown?][] = [
    ['PUT', '/api/settings/ACC_DATA_GUARD', { value: '0' }], ['DELETE', '/api/settings/ACC_DATA_GUARD'],
    ['POST', `${p}/command-rules`, { pattern: 'rm' }], ['DELETE', `${p}/command-rules/c1`],
    ...['approvalPolicy', 'trustedScripts', 'fullAccess', 'runUnreadable', 'keepRuntimeMcp'].map((k): [string, string, unknown] => ['PATCH', p, { [k]: k === 'approvalPolicy' ? { shell: 'allow-logged' } : true }]),
    ['PATCH', p, { privateHosts: ['nas.local'] }],
    ['PATCH', p, { triggers: { webhooks: true } }],
    ['PUT', `${p}/limits`, {}], ['PUT', `${p}/mcp/c1`, { enabled: true }], ['PUT', `${p}/mcp/c1/tools/t1`, { rule: 'allow' }], ['POST', `${p}/mcp/c1/approve`, {}],
    ['POST', '/api/mcp/connections', { name: 'x', url: 'https://x.test/mcp' }], ['POST', '/api/mcp/connections/c1/trust', {}], ['DELETE', '/api/mcp/connections/c1'],
    ['POST', '/api/pairing/device', {}],
    ['POST', '/api/sessions', { projectId: 'p1', provider: 'x', prompt: 'go', confirmDangerous: true }], ['POST', '/api/sessions', { projectId: 'p1', provider: 'x', prompt: 'go', team: {} }],
    ['POST', '/api/sessions/s1/approvals/a1', { decision: 'allow' }], ['POST', '/api/sessions/s1/data-labels/l1/clear', {}],
    ['POST', '/api/workflows/w1/versions/v1/approve', {}], ['POST', '/api/workflows/w1/publish', {}],
    ['POST', '/api/memory/entries', { text: 'x' }], ['POST', '/api/memory/proposed/m1/accept', {}], ['POST', '/api/memory/proposed/accept-all', {}],
    ['PUT', '/api/personas/x1/placement', {}], ['PUT', `${p}/runs/study`, { on: false }], ['POST', `${p}/runs/accept`, {}],
    ['PUT', '/api/approval-channels/telegram/token', { token: 'x' }], ['PUT', '/api/providers/x/key', { key: 'x' }], ['POST', '/api/providers/x/consent', {}],
    ['DELETE', p, {}], ['POST', '/api/user-harness/enable', {}], ['POST', '/api/memory/kit/p1/decisions', {}],
  ];

  it.each(refused)('%s %s is refused with Do this in the ERZA page', async (method, path, body) => {
    const res = await call(off(), method, path, body);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toMatch(/Do this in the ERZA page/);
  });

  it('reads everything and makes the writes the command line documents', async () => {
    const t = off();
    expect((await call(t, 'GET', '/api/settings')).status).toBe(200);
    expect((await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Cli made' }, token: t.token })).status).toBe(201);
    expect((await call(t, 'POST', '/api/lifecycle/stop', { force: false })).status).not.toBe(403);
  });

  it('audits a refusal once, with method and path only', async () => {
    const t = off();
    await call(t, 'PUT', '/api/settings/ACC_DATA_GUARD', { value: 'hunter2-body' });
    await call(t, 'PUT', '/api/settings/ACC_DATA_GUARD', { value: 'hunter2-body' });
    const rows = t.services.audit.snapshot({ area: 'access' }).rows.filter((r) => r.action === 'token file refused');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ detail: 'PUT /api/settings/ACC_DATA_GUARD', outcome: 'denied' });
    expect(JSON.stringify(rows)).not.toContain('hunter2-body');
  });

  it('cannot take a browser session: no pairing code is returned, the server opens the browser itself', async () => {
    const opened: string[] = [];
    const t = makeApp({ ACC_CLI_FULL: '0' }, undefined, undefined, { openBrowser: (url) => opened.push(url) });
    const body = (await (await call(t, 'POST', '/api/pairing')).json()) as Record<string, unknown>;
    expect(body).toEqual({ opened: true, expiresInSeconds: expect.any(Number) });
    const code = new URL(opened[0]!).searchParams.get('code')!;
    expect(JSON.stringify(body)).not.toContain(code);
  });

  it('cannot loosen the floor: approval policy, trust and full access stay as they were', async () => {
    const t = off();
    const project = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Floor' }, token: t.token })).body.project;
    for (const body of [{ approvalPolicy: { shell: 'allow-logged' } }, { trustedScripts: true }, { fullAccess: true }]) {
      expect((await call(t, 'PATCH', `/api/projects/${project.id}`, body)).status).toBe(403);
    }
    const after = t.registry.get(project.id)!;
    expect(after.approvalPolicy).toBeUndefined();
    expect(after.trustedScripts).toBeUndefined();
    expect(after.fullAccess).toBeUndefined();
  });

  it('a paired browser still does all of it', async () => {
    const t = off();
    const cookie = await browser(t);
    const res = await t.request('/api/settings/ACC_DATA_GUARD', { method: 'PUT', token: null, body: { value: '1' }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect(res.status).toBe(200);
  });

  it('with ACC_CLI_FULL=1 the token file does everything as before', async () => {
    const t = makeApp({ ACC_CLI_FULL: '1' });
    expect((await call(t, 'PUT', '/api/settings/ACC_DATA_GUARD', { value: '1' })).status).toBe(200);
    expect((await call(t, 'PUT', '/api/settings/ACC_DATA_GUARD', { value: '0', confirmDangerous: true })).status).toBe(403);
    expect(t.config.dataGuard).toBe(true);
    expect(((await (await call(t, 'POST', '/api/pairing')).json()) as { code?: string }).code).toBeTruthy();
  });
});

describe('what the command line writes', () => {
  const root = path.resolve(import.meta.dirname, '../../cli/commands');
  const concrete = (route: string) => route.replace(/\$\{[^}]*\}/g, 'x').replace(/\?.*$/, '');
  const WRITE = /api\.(post|put|delete)(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\(\s*(?:`([^`]*)`|'([^']*)')/g;
  const found = fs.readdirSync(root).flatMap((file) => [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(WRITE)].map((m) => ({ file, method: m[1]!.toUpperCase(), path: concrete(m[2] ?? m[3]!) })));
  // update.ts and open.ts name their route by a variable or a constant.
  const writes = [...found.filter((w) => w.path !== '/api/lifecycle/x'), ...['update', 'restart'].map((k) => ({ file: 'update.ts', method: 'POST', path: `/api/lifecycle/${k}` })), { file: 'open.ts', method: 'POST', path: '/api/pairing' }];

  it('finds the writes the source makes', () => { expect(writes.length).toBeGreaterThan(8); });
  it.each(writes.map((w) => [w.file, w.method, w.path]))('%s: %s %s is on the allow-list', (_file, method, route) => {
    expect(CLI_ALLOWED.some((r) => r.method === method && r.path.test(route!))).toBe(true);
  });
  it('and every listed write is made by the command line or the user-level tools', () => {
    const used = [...writes.map((w) => `${w.method} ${w.path}`), 'POST /api/user-tools/x', 'POST /api/memory/proposed'];
    for (const r of CLI_ALLOWED) expect(used.some((u) => { const [m, ...rest] = u.split(' '); return m === r.method && r.path.test(rest.join(' ')); }), String(r.path)).toBe(true);
  });
});

describe('memory remember is a proposal', () => {
  it('queues it for the page and writes no entry, and the token file cannot accept it', async () => {
    const t = off();
    const made = await t.json<{ result: string } & MemoryResponse>('/api/memory/proposed', { method: 'POST', body: { text: 'Prefer tabs over spaces.', kind: 'preference' }, token: t.token });
    expect(made.status).toBe(201);
    expect(made.body.result).toBe('proposed');
    expect(made.body.entries).toHaveLength(0);
    expect(made.body.proposed.map((x) => x.text)).toEqual(['Prefer tabs over spaces.']);
    const id = made.body.proposed[0]!.id;
    expect((await call(t, 'POST', `/api/memory/proposed/${id}/accept`)).status).toBe(403);
    expect(t.services.memory.current()).toHaveLength(0);
    const accepted = await t.request(`/api/memory/proposed/${id}/accept`, { method: 'POST', token: null, body: {}, headers: { cookie: await browser(t), 'sec-fetch-site': 'same-origin' } });
    expect(accepted.status).toBe(200);
    expect(t.services.memory.current().map((e) => e.text)).toEqual(['Prefer tabs over spaces.']);
  });

  it('says so when it is already known or looks like a secret', async () => {
    const t = off();
    await call(t, 'POST', '/api/memory/proposed', { text: 'The release branch is main.' });
    expect(((await (await call(t, 'POST', '/api/memory/proposed', { text: 'The release branch is main.' })).json()) as { result: string }).result).toBe('known');
    expect(((await (await call(t, 'POST', '/api/memory/proposed', { text: 'password is hunter2hunter2' })).json()) as { result: string }).result).toBe('turned-down');
  });
});
