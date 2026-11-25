import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TeamTaskResult } from '../../contracts/api.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { delegate, settle, setup, startLead, workerTeam } from '../support/ask-world.ts';

describe('a dispatcher hands work to member personas', () => {
  it('a member works as itself: its own persona, agent and monthly cap, carrying the lead\'s refusals', async () => {
    const c = await setup();
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder', writes: ['src/**'] }]));
      const t = await delegate(c, lead.id, { personaId: c.ids.builder });
      expect(t.status, t.body.error).toBe(201);
      const child = c.app.sessions.get(t.body.sessionId)!;
      expect(child).toMatchObject({ parentId: lead.id, profileId: 'builder', provider: 'builder', memberAsks: [], teamWrites: ['src/**'], persona: { id: c.ids.builder, name: 'Builder', budgetUsdPerMonth: 7 } });
      expect(child.persona!.denies).toEqual(['write']);
      expect(child.team).toBeUndefined();
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('overlapping members never run together in the same folder; in separate worktrees they may, and nothing is merged without the person', async () => {
    const c = await setup({ ACC_ISOLATION_DIR: path.join(tempDir('dispatch-wt'), 'copies') }, plainRepo('dispatch-iso'));
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder', writes: ['src/**'] }, { key: 'tester', writes: ['src/a.ts'] }], { isolateChildren: true }));
      const first = await delegate(c, lead.id, { personaId: c.ids.builder, title: 'Build', instructions: 'HOLD' });
      expect(first.status, first.body.error).toBe(201);
      const second = await delegate(c, lead.id, { personaId: c.ids.tester, title: 'Test', instructions: 'HOLD' });
      expect(second.status, second.body.error).toBe(201);
      expect(first.body.isolated).toBe(true);
      expect(c.app.sessions.get(second.body.sessionId)!.root).not.toBe(c.app.sessions.get(first.body.sessionId)!.root);
      c.app.sessions.cancel(second.body.sessionId, 'person');
      await settle(c, second.body.sessionId);
      const child = c.app.sessions.get(first.body.sessionId)!;
      expect(path.resolve(child.root)).not.toBe(path.resolve(c.project.path));
      c.app.sessions.cancel(child.id, 'person');
      await settle(c, child.id);
      const r = await c.app.json<TeamTaskResult>(`/api/projects/${c.project.id}/tools/team/result`, { method: 'POST', body: { leadId: lead.id, taskId: first.body.id } });
      expect(r.body.review?.state).toBe('active');

      const shared = await startLead(c, workerTeam(c, [{ key: 'builder', writes: ['src/**'] }, { key: 'tester', writes: ['src/a.ts'] }], { isolateChildren: false }));
      const one = await delegate(c, shared.id, { personaId: c.ids.builder, title: 'Build', instructions: 'HOLD' });
      expect(one.status, one.body.error).toBe(201);
      const two = await delegate(c, shared.id, { personaId: c.ids.tester, title: 'Test', instructions: 'HOLD' });
      expect(two.status).toBe(409);
      expect(two.body.error).toMatch(/overlaps/);
      c.app.sessions.cancel(one.body.sessionId, 'person');
      await settle(c, one.body.sessionId);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('a task that does not fit the run budget is refused to the lead; the step costs the lead plus its members', async () => {
    const c = await setup({ ACC_UNATTENDED_MAX_BUDGET_USD: '1' });
    try {
      const lead = await startLead(c, workerTeam(c, [{ key: 'builder' }, { key: 'tester' }], { budgetUsd: 1.5 }));
      const first = await delegate(c, lead.id, { personaId: c.ids.builder });
      expect(first.status, first.body.error).toBe(201);
      expect(c.app.sessions.get(first.body.sessionId)!).toBeTruthy();
      const second = await delegate(c, lead.id, { personaId: c.ids.tester });
      expect(second.status).toBe(429);
      expect(second.body.error).toMatch(/sets aside \$1\.00 of the run budget/);
      await settle(c, first.body.sessionId);
      expect(c.app.services.stepTeam.spent!(lead.id)).toBeCloseTo(0.4);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});
