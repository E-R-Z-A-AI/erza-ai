import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import { browserAccess } from '../../server/src/features/browser/index.ts';
import { BROWSER_VERBS } from '../../server/src/features/browser/classify.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { makeApp, type TestApp } from '../support/app.ts';

const REMOTE = 'mybox.tail1234.ts.net';
const FORBIDDEN_WORDS = /cookie|evaluate|script|cdp|devtools|javascript/i;

async function setup(env: Record<string, string> = {}) {
  const app = makeApp(env);
  const create = async (name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name } })).body.project;
  return { app, a: await create('Alpha'), b: await create('Beta') };
}

const noBrowser = (app: TestApp) => expect(app.services.browser.sessions.list()).toEqual([]);

describe('agent browser routes: feature off', () => {
  it('refuses to start, refuses agent tools, and reports itself off', async () => {
    const { app, a } = await setup();
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: a.id });
    expect((await app.json('/api/browser/sessions', { method: 'POST', body: { projectId: a.id } })).status).toBe(403);
    expect((await app.json(`/api/projects/${a.id}/tools/browser/open`, { method: 'POST', body: {}, token })).status).toBe(403);
    const listed = await app.json<{ enabled: boolean; sessions: unknown[] }>('/api/browser/sessions');
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ enabled: false, sessions: [] });
    noBrowser(app);
  });
});

describe('agent browser routes: who may drive (AC-12)', () => {
  it('refuses a session token on every route except the tool route', async () => {
    const { app, a } = await setup({ ACC_BROWSER_ENABLED: '1' });
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: a.id });
    const calls: [string, string, unknown?][] = [
      ['GET', '/api/browser/sessions/x/stream'], ['POST', '/api/browser/sessions/x/input', { epoch: 0, events: [] }],
      ['POST', '/api/browser/sessions/x/control', { action: 'take', epoch: 0 }], ['POST', '/api/browser/sessions', { projectId: a.id }],
      ['GET', '/api/browser/sessions'], ['GET', '/api/browser/sessions/x'], ['DELETE', '/api/browser/sessions/x'],
      ['POST', '/api/browser/sessions/x/tabs', { action: 'open', epoch: 0 }], ['GET', '/api/browser/sessions/x/actions'],
    ];
    for (const [method, path, body] of calls) {
      expect((await app.request(path, { method, body, token })).status, `${method} ${path}`).toBe(403);
    }
    noBrowser(app);
  });

  it('refuses the token file on the person-only routes', async () => {
    const { app } = await setup({ ACC_BROWSER_ENABLED: '1' });
    for (const path of ['/api/browser/sessions/x/control', '/api/browser/sessions/x/input']) {
      expect((await app.request(path, { method: 'POST', body: { epoch: 0, action: 'take', events: [] }, token: app.token })).status, path).toBe(403);
    }
    noBrowser(app);
  });

  it('refuses a paired remote device: only the person at this computer drives', async () => {
    const { app, a } = await setup({ ACC_BROWSER_ENABLED: '1', ACC_REMOTE_HOSTS: REMOTE, ACC_REMOTE_USERS: 'alice@example.com' });
    const headers = { host: REMOTE, 'tailscale-user-login': 'alice@example.com' };
    expect((await app.request('/api/browser/sessions', { method: 'POST', headers, body: { projectId: a.id } })).status).toBe(403);
    expect((await app.request('/api/browser/sessions/x/input', { method: 'POST', headers, body: { epoch: 0, events: [] } })).status).toBe(403);
    expect((await app.request('/api/browser/sessions/x/control', { method: 'POST', headers, body: { action: 'take', epoch: 0 } })).status).toBe(403);
    noBrowser(app);
  });
});

describe('agent browser routes: the owner is the credential (AC-3)', () => {
  it('keeps every agent inside its own project and its own browser', async () => {
    const { app, a, b } = await setup({ ACC_BROWSER_ENABLED: '1' });
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: a.id });
    const tool = (project: string, verb: string, body: unknown, as: string = token) => app.json<{ error?: string }>(`/api/projects/${project}/tools/browser/${verb}`, { method: 'POST', body, token: as });

    expect((await tool(b.id, 'click', { ref: 'e1' })).status).toBe(403);
    const person = await tool(a.id, 'click', { ref: 'e1' }, app.token);
    expect(person.status).toBe(403);
    expect(person.body.error).toMatch(/agent session|token file/);

    const named = await tool(a.id, 'click', { sessionId: 's2', browserId: 'someone-elses', ref: 'e1' });
    expect(named.status).toBe(409);
    expect(named.body.error).toMatch(/No browser is open for this session/);

    expect((await tool(a.id, 'evaluate', {})).status).toBe(404);
    noBrowser(app);
  });
});

describe('agent browser routes: no cookie, script or devtools surface (AC-10)', () => {
  it('has no such route or verb, and declares every browser route in the access table', async () => {
    const { app } = await setup({ ACC_BROWSER_ENABLED: '1' });
    const routes = app.hono.routes.filter((r) => r.method !== 'ALL' && r.path.includes('/browser')).map((r) => `${r.method} ${r.path}`);
    expect(routes.length).toBeGreaterThanOrEqual(Object.keys(browserAccess).length);
    for (const key of [...routes, ...Object.keys(browserAccess)]) expect(key, key).not.toMatch(FORBIDDEN_WORDS);
    for (const verb of BROWSER_VERBS) expect(verb, verb).not.toMatch(FORBIDDEN_WORDS);
    for (const key of routes) expect(routeAccess[key], key).toBeDefined();
    for (const key of Object.keys(browserAccess)) expect(routes, key).toContain(key);
  });
});
