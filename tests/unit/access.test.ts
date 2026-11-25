import { Hono, type Context } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { authorise, OwnerAuthoriser, PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { CREDENTIAL_KEY } from '../../server/src/shared/security.ts';
import { LocalIdentity } from '../../server/src/features/access/identity.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { makeApp } from '../support/app.ts';

const owner: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const session: Actor = { id: 's1', kind: 'agent', instance: 'local' };
const authoriser = new OwnerAuthoriser();

describe('the authoriser', () => {
  it('lets the local owner act', () => {
    expect(authoriser.can(owner, 'memory.change').allow).toBe(true);
    expect(authoriser.can(owner, 'memory.read')).toMatchObject({ allow: true, obligations: [] });
  });

  it('gives an agent no more than its own tools and executor, and other kinds nothing', () => {
    for (const action of ['tools.call', 'executor.call']) expect(authoriser.can(session, action).allow).toBe(true);
    for (const action of ['projects.change', 'settings.change', 'mcp.change', 'lifecycle.change']) expect(authoriser.can(session, action).allow).toBe(false);
    expect(authoriser.can({ id: 'k', kind: 'apikey', instance: 'local' }, 'tools.call').allow).toBe(false);
    expect(authoriser.can({ ...owner, instance: 'other' }, 'memory.read').allow).toBe(false);
  });
});

describe('deny by default', () => {
  const rows: AuditNote[] = [];
  const build = (table: Parameters<typeof authorise>[0], credential: unknown) => {
    const app = new Hono();
    app.use('*', async (c, next) => { if (credential) (c as Context).set(CREDENTIAL_KEY, credential); await next(); });
    app.use('*', authorise(table, new LocalIdentity(), authoriser, (n) => rows.push(n)));
    app.get('/declared', (c) => c.text('ok'));
    app.get('/open', (c) => c.text('ok'));
    app.get('/undeclared', (c) => c.text('ok'));
    return app;
  };
  const table = { 'GET /declared': { action: 'things.read' }, 'GET /open': 'public' as const };

  it('refuses a route that declares nothing, and records who and why', async () => {
    rows.length = 0;
    const res = await build(table, { kind: 'owner' }).request('/undeclared');
    expect(res.status).toBe(403);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: 'person', area: 'access', outcome: 'denied' });
    expect(rows[0].detail).toMatch(/person owner.*declares no action/);
  });

  it('serves declared and public routes, and records the denial of an agent once (AC-7)', async () => {
    expect((await build(table, { kind: 'owner' }).request('/declared')).status).toBe(200);
    expect((await build(table, undefined).request('/open')).status).toBe(200);
    expect((await build(table, undefined).request('/declared')).status).toBe(401);
    rows.length = 0;
    const res = await build(table, { kind: 'session', sessionId: 's1' }).request('/declared');
    expect(res.status).toBe(403);
    expect(rows).toEqual([expect.objectContaining({ actor: 'agent', action: 'denied things.read', outcome: 'denied' })]);
    expect(rows[0].detail).toMatch(/agent s1: A session may not things.read/);
  });
});

describe('every route of the bridge', () => {
  it('declares an action or is public (AC-1)', () => {
    const t = makeApp({ ACC_EXECUTOR_UNATTENDED: '1', ACC_TRIAL: '1', ACC_MCP_PROXY: '1' });
    const routes = t.hono.routes.filter((r) => r.method !== 'ALL');
    expect(routes.length).toBeGreaterThan(250);
    expect(routes.map((r) => `${r.method} ${r.path}`).filter((k) => !(k in routeAccess))).toEqual([]);
  });

  it('answers /api/me/capabilities for the owner and refuses a session token', async () => {
    const t = makeApp();
    const { status, body } = await t.json<{ actor: { kind: string }; scopes: { scope: unknown; resources: Record<string, string[]> }[] }>('/api/me/capabilities');
    expect(status).toBe(200);
    expect(body.actor.kind).toBe('person');
    expect(body.scopes[0].scope).toEqual(PERSONAL_SCOPE);
    expect(body.scopes[0].resources.memory).toEqual(expect.arrayContaining(['read', 'change']));
    const token = t.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1' });
    expect((await t.request('/api/me/capabilities', { token })).status).toBe(403);
  });
});
