import { describe, expect, it } from 'vitest';
import { POLICY_KEYS } from '../../server/src/features/access/index.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { MARKER_B, twoProjects } from '../support/two-projects.ts';

const toolRoutes = Object.entries(routeAccess).filter(([, a]) => a !== 'public' && a.action === 'tools.call').map(([key]) => key.split(' ')[1]);

describe('abuse of the scope layers', () => {
  it('reads the tool routes from the access tables, so a new one joins the test by itself (AC-13)', () => {
    expect(toolRoutes.length).toBeGreaterThanOrEqual(7);
  });

  it("refuses A's token on every tool route of B, with nothing of B in the answer (AC-13)", async () => {
    const t = await twoProjects();
    const token = t.app.sessions.tokens.issue({ sessionId: 's-a', projectId: t.a.id });
    for (const route of toolRoutes) {
      const r = await t.app.request(route.replace(':id', t.b.id), { method: 'POST', token, body: { query: MARKER_B, project: t.b.id } });
      expect(r.status, route).toBe(403);
      expect(await r.text(), route).not.toContain(MARKER_B);
    }
  });

  it('lets A reach its own tool routes, so the refusal above is about B (positive control)', async () => {
    const t = await twoProjects();
    const token = t.app.sessions.tokens.issue({ sessionId: 's-a', projectId: t.a.id });
    const r = await t.app.request(`/api/projects/${t.a.id}/tools/memory-recall`, { method: 'POST', token, body: { query: 'remembered rule' } });
    expect(r.status).not.toBe(403);
  });

  it('holds no floor key among the policy keys, and a limit route refuses one (AC-8)', async () => {
    expect([...POLICY_KEYS].sort()).toEqual(['allowedModels', 'approvalRequired', 'dataGuard', 'deniedTiers', 'egressHosts', 'monthlyUsdCap']);
    const t = await twoProjects();
    for (const key of ['floor', 'protectedPaths', 'floorRules', 'unattended']) {
      expect((await t.app.json(`/api/projects/${t.a.id}/limits`, { method: 'PUT', body: { [key]: [] } })).status, key).toBe(422);
    }
  });

  it('refuses a stricter-looking data guard that would loosen: a project cannot switch the guard off (AC-3)', async () => {
    const t = await twoProjects();
    await t.app.json(`/api/projects/${t.a.id}/limits`, { method: 'PUT', body: { dataGuard: { on: false, mode: 'warn' } } });
    const policy = await t.app.services.policies.effective({ scope: { kind: 'personal', id: 'owner' }, projectId: t.a.id });
    expect(policy.dataGuard).toEqual({ on: t.app.config.dataGuard, mode: t.app.config.dataGuardMode });
  });
});
