import { describe, expect, it } from 'vitest';
import { sessionMayCall, SessionTokens } from '../../server/src/shared/session-tokens.ts';

const scope = { sessionId: 'lead-1', projectId: 'p1' };
const may = (method: string, path: string, body: unknown = {}) => sessionMayCall(scope, method, path, async () => (typeof body === 'string' ? body : JSON.stringify(body)));

describe('what a session token may call', () => {
  it("reaches its own project's tools and nothing of another project", async () => {
    expect(await may('POST', '/api/projects/p1/tools/knowledge/search')).toBe(true);
    expect(await may('POST', '/api/projects/p2/tools/knowledge/search')).toBe(false);
    expect(await may('GET', '/api/projects/p1/tools/knowledge/search')).toBe(false);
    expect(await may('POST', '/api/projects/p1/settings')).toBe(false);
  });

  it('acts for a team only as the lead it belongs to, whatever leadId the body claims', async () => {
    for (const verb of ['delegate', 'status', 'result', 'list', 'cancel']) {
      expect(await may('POST', `/api/projects/p1/tools/team/${verb}`, { leadId: 'lead-1' }), verb).toBe(true);
      expect(await may('POST', `/api/projects/p1/tools/team/${verb}`, { leadId: 'someone-else' }), verb).toBe(false);
    }
    expect(await may('POST', '/api/projects/p1/tools/team/list', {})).toBe(false);
    expect(await may('POST', '/api/projects/p1/tools/team/list', 'not json')).toBe(false);
  });

  it('reaches only its own executor session', async () => {
    expect(await may('POST', '/api/executor/lead-1/run')).toBe(true);
    expect(await may('POST', '/api/executor/other/run')).toBe(false);
    expect(await may('POST', '/api/executor/mcp-check', { sessionId: 'lead-1', projectId: 'p1' })).toBe(true);
    expect(await may('POST', '/api/executor/mcp-check', { sessionId: 'other', projectId: 'p1' })).toBe(false);
  });

  it('forgets a revoked token', () => {
    const tokens = new SessionTokens();
    const t = tokens.issue(scope);
    expect(tokens.scope(t)).toEqual(scope);
    tokens.revoke(t);
    expect(tokens.scope(t)).toBeUndefined();
  });
});
