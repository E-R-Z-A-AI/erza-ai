import { describe, expect, it } from 'vitest';
import { MARKER_A, MARKER_EVERY, MARKER_B, twoProjects } from '../support/two-projects.ts';

describe('project isolation', () => {
  it('tells a session in A only A and the every-project markers (AC-14)', async () => {
    const { a, b, extras } = await twoProjects();
    const forA = await extras(a.id);
    expect(forA).toContain(MARKER_A);
    expect(forA).toContain(MARKER_EVERY);
    expect(forA).not.toContain(MARKER_B);
    const forB = await extras(b.id);
    expect(forB).toContain(MARKER_B);
    expect(forB).not.toContain(MARKER_A);
  });

  it('refuses a token of A on every project B tool route (AC-13)', async () => {
    const { app, a, b } = await twoProjects();
    const token = app.sessions.tokens.issue({ sessionId: 's-a', projectId: a.id });
    for (const tool of ['memory/search', 'knowledge/search', 'personal/projects', 'graph-overview']) {
      const r = await app.request(`/api/projects/${b.id}/tools/${tool}`, { method: 'POST', token, body: { query: MARKER_B } });
      expect(r.status, tool).toBe(403);
      expect(await r.text(), tool).not.toContain(MARKER_B);
    }
    expect((await app.request(`/api/projects/${b.id}`, { token })).status).toBe(403);
  });

  it('lets only the person read a project limit row', async () => {
    const { app, a } = await twoProjects();
    const token = app.sessions.tokens.issue({ sessionId: 's-a', projectId: a.id });
    expect((await app.request(`/api/projects/${a.id}/limits`, { token })).status).toBe(403);
  });
});
