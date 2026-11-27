import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BrowserAuth, ownerOnlyCommand } from '../../server/src/features/auth/index.ts';
import { makeApp } from '../support/app.ts';

const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const pairedCookie = async (app: ReturnType<typeof makeApp>) => {
  const { code } = app.services.auth.issueCode();
  const r = await app.request(`/pair?code=${code}`, { token: null });
  return { response: r, cookie: cookieOf(r) };
};

describe('browser pairing', () => {
  it('serves no token and asks an unpaired browser to run erza open', async () => {
    const app = makeApp();
    const r = await app.request('/', { token: null });
    expect(r.status).toBe(401);
    const html = await r.text();
    expect(html).toContain('erza open');
    expect(html).not.toContain(fs.readFileSync(path.join(app.config.dataDir, 'token'), 'utf8'));
  });

  it('needs the master token to mint a code', async () => {
    const app = makeApp();
    expect((await app.request('/api/pairing', { method: 'POST', token: null })).status).toBe(401);
  });

  it('burns the code and sets an HttpOnly SameSite=Strict cookie that is not the master token', async () => {
    const app = makeApp();
    const { code } = app.services.auth.issueCode();
    const first = await app.request(`/pair?code=${code}`, { token: null });
    expect(first.status).toBe(302);
    const setCookie = first.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toContain('Path=/');
    expect((await app.request(`/pair?code=${code}`, { token: null })).status).toBe(403);
  });

  it('rejects an expired code', async () => {
    let now = 0;
    const auth = new BrowserAuth(makeApp().store, 120_000, 3_600_000, () => now);
    const { code } = auth.issueCode();
    now = 121_000;
    expect(auth.redeem(code, 'local')).toBeNull();
  });

  it('lets the cookie read the page and the API, and refuses a state change from another site', async () => {
    const app = makeApp();
    const { cookie } = await pairedCookie(app);
    expect((await app.request('/', { token: null, headers: { cookie } })).status).not.toBe(401);
    expect((await app.request('/api/health', { token: null, headers: { cookie } })).status).toBe(200);
    const post = (headers: Record<string, string>) => app.request('/api/projects', { method: 'POST', token: null, body: { path: '/nowhere' }, headers: { cookie, ...headers } });
    expect((await post({})).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-origin' })).status).not.toBe(403);
  });

  it('does not let a cookie mint pairing codes or a wrong cookie in', async () => {
    const app = makeApp();
    const { cookie } = await pairedCookie(app);
    expect((await app.request('/api/pairing', { method: 'POST', token: null, headers: { cookie, 'sec-fetch-site': 'same-origin' } })).status).toBe(401);
    expect((await app.request('/api/health', { token: null, headers: { cookie: 'acc_browser_4599=forged' } })).status).toBe(401);
  });
});

describe('token file protection', () => {
  it('builds an icacls command for the current user on Windows', () => {
    expect(ownerOnlyCommand('C:\data\token', 'win32', 'noor')).toEqual(['icacls', ['C:\data\token', '/inheritance:r', '/grant:r', 'noor:F']]);
  });

  it('builds chmod 600 elsewhere', () => {
    expect(ownerOnlyCommand('/data/token', 'linux', 'noor')).toEqual(['chmod', ['600', '/data/token']]);
  });
});

describe('pairing a remote device', () => {
  const REMOTE = 'mybox.tailnet.ts.net';
  const env = { ACC_REMOTE_HOSTS: REMOTE, ACC_REMOTE_USERS: 'me@example.com' };
  const remote = { host: REMOTE, 'tailscale-user-login': 'me@example.com', 'sec-fetch-site': 'same-origin' };
  const local = { 'sec-fetch-site': 'same-origin' };

  it('lets a local cookie session mint a device link for the remote host', async () => {
    const app = makeApp(env);
    const { cookie } = await pairedCookie(app);
    const r = await app.request('/api/pairing/device', { method: 'POST', token: null, headers: { cookie, ...local } });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { url: string }).url).toContain(`https://${REMOTE}/pair?code=`);
  });

  it('refuses a device link when phone access is off', async () => {
    const app = makeApp();
    const { cookie } = await pairedCookie(app);
    expect((await app.request('/api/pairing/device', { method: 'POST', token: null, headers: { cookie, ...local } })).status).toBe(409);
  });

  it('keeps a device session remote: it cannot mint, and the remote allowlist still applies', async () => {
    const app = makeApp(env);
    const { cookie: localCookie } = await pairedCookie(app);
    const minted = (await (await app.request('/api/pairing/device', { method: 'POST', token: null, headers: { cookie: localCookie, ...local } })).json()) as { code: string };
    const paired = await app.request(`/pair?code=${minted.code}`, { token: null, headers: { host: REMOTE, 'tailscale-user-login': 'me@example.com' } });
    expect(paired.status).toBe(302);
    expect(paired.headers.get('set-cookie')).toMatch(/Secure/i);
    const device = cookieOf(paired);
    const call = (path: string, method = 'GET', cookie = device) => app.request(path, { method, token: null, body: method === 'POST' ? {} : undefined, headers: { cookie, ...remote } });
    expect((await call('/api/health')).status).toBe(200);
    expect((await call('/api/pairing/device', 'POST')).status).toBe(403);
    expect((await call('/api/projects', 'POST')).status).toBe(403);
    expect((await call('/api/health', 'GET', localCookie)).status).toBe(401);
  });

  it('does not redeem a device code on the local host, nor a local code on the remote host', async () => {
    const app = makeApp(env);
    const { cookie } = await pairedCookie(app);
    const device = (await (await app.request('/api/pairing/device', { method: 'POST', token: null, headers: { cookie, ...local } })).json()) as { code: string };
    expect((await app.request(`/pair?code=${device.code}`, { token: null })).status).toBe(403);
    const { code } = app.services.auth.issueCode();
    expect((await app.request(`/pair?code=${code}`, { token: null, headers: { host: REMOTE, 'tailscale-user-login': 'me@example.com' } })).status).toBe(403);
  });
});

describe('signing out every paired device', () => {
  const local = { 'sec-fetch-site': 'same-origin' };

  it('ends every browser session, for the person at this computer only, and says so in Activity', async () => {
    const app = makeApp();
    const { cookie } = await pairedCookie(app);
    const { cookie: other } = await pairedCookie(app);
    expect((await app.request('/api/pairing/revoke-all', { method: 'POST', body: {} })).status).toBe(200);
    expect((await app.request('/api/health', { token: null, headers: { cookie, ...local } })).status).toBe(401);
    expect((await app.request('/api/health', { token: null, headers: { cookie: other, ...local } })).status).toBe(401);
    expect(app.services.audit.snapshot({ area: 'access' }).rows.some((r) => r.action === 'paired devices signed out')).toBe(true);
  });

  it('is refused for the command line token file', async () => {
    const app = makeApp();
    expect((await app.request('/api/pairing/revoke-all', { method: 'POST', token: app.token, body: {} })).status).toBe(403);
  });
});
