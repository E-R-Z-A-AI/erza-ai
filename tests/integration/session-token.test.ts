import { describe, expect, it } from 'vitest';
import { makeApp } from '../support/app.ts';

describe('a session token', () => {
  const app = makeApp();
  const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1' });
  const call = (path: string, method = 'POST', body: unknown = {}) => app.request(path, { method, body: method === 'GET' ? undefined : body, token });

  it('reaches its own project tools and executor, and the proxy check for itself', async () => {
    expect((await call('/api/projects/p1/tools/knowledge-search')).status).not.toBe(401);
    expect((await call('/api/projects/p1/tools/knowledge-search')).status).not.toBe(403);
    expect((await call('/api/executor/s1/run')).status).not.toBe(403);
    expect((await call('/api/executor/mcp-check', 'POST', { sessionId: 's1', projectId: 'p1' })).status).not.toBe(403);
  });

  it('is refused everywhere else', async () => {
    const refused: [string, string, unknown?][] = [
      ['/api/projects/p2/tools/knowledge-search', 'POST'], ['/api/executor/s2/run', 'POST'],
      ['/api/executor/mcp-check', 'POST', { sessionId: 's2', projectId: 'p1' }], ['/api/executor/mcp-check', 'POST', 'not json'],
      ['/api/projects', 'GET'], ['/api/settings/ACC_DATA_GUARD', 'PUT', { value: '0' }], ['/api/sessions', 'POST', {}],
      ['/api/sessions/s1/approvals/a1', 'POST', { decision: 'allow-always' }], ['/api/schedules', 'POST', {}], ['/api/providers', 'POST', {}],
      ['/api/mcp/connections', 'POST', {}], ['/api/lifecycle/stop', 'POST', {}], ['/api/projects/p1', 'PATCH', { fullAccess: true }], ['/api/projects/p1', 'PATCH', { runUnreadable: true }], ['/api/projects/p1', 'PATCH', { trustedScripts: true }],
      ['/api/projects/p1/tools/knowledge-search', 'GET'],
    ];
    for (const [path, method, body] of refused) expect((await call(path, method, body)).status, `${method} ${path}`).toBe(403);
  });

  it('stops working once revoked, and a made-up token never works', async () => {
    app.sessions.tokens.revoke(token);
    expect((await call('/api/projects/p1/tools/knowledge-search')).status).toBe(401);
    expect((await app.request('/api/projects', { token: 'guess' })).status).toBe(401);
  });
});
