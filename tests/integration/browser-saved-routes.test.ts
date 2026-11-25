import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { BrowserSignInsResponse } from '../../contracts/browser.ts';
import { makeApp } from '../support/app.ts';

const REMOTE = 'mybox.tail1234.ts.net';

async function setup() {
  const app = makeApp({ ACC_BROWSER_ENABLED: '1', ACC_REMOTE_HOSTS: REMOTE, ACC_REMOTE_USERS: 'alice@example.com' });
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Alpha' } })).body.project;
  return { app, id: project.id };
}

const writes = (id: string): [string, string, unknown?][] => [
  ['POST', `/api/projects/${id}/browser/profiles`, { name: 'Shop' }],
  ['DELETE', `/api/projects/${id}/browser/profiles/x`],
  ['POST', `/api/projects/${id}/browser/sign-ins`, { label: 'Bank', origin: 'https://bank.example', username: 'u', password: 'p' }],
  ['DELETE', `/api/projects/${id}/browser/sign-ins/x`],
  ['PUT', `/api/projects/${id}/browser/sites/bank.example`, { decision: 'allow' }],
  ['DELETE', `/api/projects/${id}/browser/sites/bank.example`],
];

describe('saved profiles, sign-ins and site rules: who may change them', () => {
  it('an agent session token reaches none of them, not even to read', async () => {
    const { app, id } = await setup();
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: id });
    const reads: [string, string][] = [['GET', `/api/projects/${id}/browser/profiles`], ['GET', `/api/projects/${id}/browser/sign-ins`], ['GET', `/api/projects/${id}/browser/sites`]];
    for (const [method, path, body] of [...writes(id), ...reads]) expect((await app.request(path, { method, body, token })).status, `${method} ${path}`).toBe(403);
    expect((await app.json(`/api/projects/${id}/tools/browser/sites`, { method: 'POST', body: { domain: 'bank.example' }, token })).status).toBe(404);
  });

  it('the token file and a paired device away from this computer cannot change them', async () => {
    const { app, id } = await setup();
    const headers = { host: REMOTE, 'tailscale-user-login': 'alice@example.com' };
    for (const [method, path, body] of writes(id)) {
      expect((await app.request(path, { method, body, token: app.token })).status, `token file ${method} ${path}`).toBe(403);
      expect((await app.request(path, { method, body, headers })).status, `remote ${method} ${path}`).toBe(403);
    }
    expect((await app.json<{ sites: unknown[] }>(`/api/projects/${id}/browser/sites`)).body.sites).toEqual([]);
  });

  it('the person at this computer sets a site rule and sees it, marked as loosening', async () => {
    const { app, id } = await setup();
    const put = await app.json(`/api/projects/${id}/browser/sites/Bank.Example`, { method: 'PUT', body: { decision: 'allow' } });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ domain: 'bank.example', decision: 'allow', risk: 'loosens' });
    expect((await app.json(`/api/projects/${id}/browser/sites/https:%2F%2Fx`, { method: 'PUT', body: { decision: 'allow' } })).status).toBe(422);
    expect((await app.json<{ sites: unknown[] }>(`/api/projects/${id}/browser/sites`)).body.sites).toHaveLength(1);
    expect((await app.request(`/api/projects/${id}/browser/sites/bank.example`, { method: 'DELETE' })).status).toBe(204);
    expect((await app.json('/api/projects/nope/browser/sites')).status).toBe(404);
  });

  it('a saved sign-in is never sent back: the list names the site only', async () => {
    const { app, id } = await setup();
    const listed = await app.json<BrowserSignInsResponse>(`/api/projects/${id}/browser/sign-ins`);
    expect(listed.body).toMatchObject({ signIns: [], enabled: false });
    if (process.platform !== 'win32' && !listed.body.vault) return;
    const made = await app.json(`/api/projects/${id}/browser/sign-ins`, { method: 'POST', body: { label: 'Bank', origin: 'https://bank.example', username: 'noor@example.com', password: 'Pw-0f-the-person' } });
    expect(made.status).toBe(201);
    const again = await app.request(`/api/projects/${id}/browser/sign-ins`);
    const text = await again.text();
    expect(text).toContain('https://bank.example');
    expect(text).not.toMatch(/noor@example\.com|Pw-0f-the-person/);
    expect(JSON.stringify(made.body)).not.toMatch(/noor@example\.com|Pw-0f-the-person/);
    expect((await app.json(`/api/projects/${id}/browser/sign-ins`, { method: 'POST', body: { label: 'Plain', origin: 'http://bank.example', username: 'u', password: 'p' } })).status).toBe(400);
  });
});
