import { describe, expect, it } from 'vitest';
import type { AuditResponse, Project, ProjectLimits, SessionResponse } from '../../contracts/api.ts';
import { localOwner } from '../../server/src/features/access/index.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { waitFor } from '../support/app.ts';
import { makeApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { twoProjects } from '../support/two-projects.ts';

const put = (app: { json: (p: string, i?: { method?: string; body?: unknown }) => Promise<{ status: number; body: any }> }, id: string, body: Record<string, unknown>) => app.json(`/api/projects/${id}/limits`, { method: 'PUT', body });

describe('project limits routes', () => {
  it('writes the project row, shows where each value comes from, and Reset restores the level above (AC-20)', async () => {
    const { app, a } = await twoProjects({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '20' });
    const events: string[] = [];
    app.services.events.on((e) => { events.push(e.name); });
    expect((await put(app, a.id, { allowedModels: ['m1'], dataGuard: { on: true } })).status).toBe(200);
    expect(events).toContain('policy-changed');
    const read = (await app.json<ProjectLimits>(`/api/projects/${a.id}/limits`)).body;
    expect(read.limits.allowedModels).toMatchObject({ value: ['m1'], from: 'project' });
    expect(read.limits.monthlyUsdCap).toMatchObject({ value: 20, from: 'personal' });
    expect(read.defaultBudgetUsd).toBe(20);
    expect((await app.json(`/api/projects/${a.id}/limits/allowedModels`, { method: 'DELETE' })).status).toBe(200);
    expect(((await app.json<ProjectLimits>(`/api/projects/${a.id}/limits`)).body).limits.allowedModels.value).toBeNull();
    expect(((await app.json<ProjectLimits>(`/api/projects/${a.id}/limits`)).body).own).toEqual({ dataGuard: { on: true } });
  });

  it('reads an older row that still holds the retired maskPeople key, and drops it on the next save', async () => {
    const { app, a } = await twoProjects();
    expect((await put(app, a.id, { allowedModels: ['m1'] })).status).toBe(200);
    const db = await app.services.databases.store('structured');
    await db.run("UPDATE policy SET policy = $1 WHERE level = 'project' AND level_id = $2", [JSON.stringify({ allowedModels: ['m1'], maskPeople: true, locked: ['maskPeople'] }), a.id]);
    app.services.policies.forget();
    expect((await app.json(`/api/projects/${a.id}/limits`)).status).toBe(200);
    expect(await app.services.policies.get('project', a.id)).toEqual({ allowedModels: ['m1'], locked: [] });
    expect((await put(app, a.id, { maskPeople: true })).status).toBe(422);
  });

  it('refuses a locked patch, an unknown key and a bad budget with 422 (AC-3)', async () => {
    const { app, a } = await twoProjects();
    expect((await put(app, a.id, { locked: ['monthlyUsdCap'] })).status).toBe(422);
    expect((await put(app, a.id, { egressHosts: { deny: ['x.test'] } })).status).toBe(422);
    expect((await put(app, a.id, { monthlyUsdCap: -1 })).status).toBe(422);
    expect((await put(app, a.id, { monthlyUsdCap: null })).status).toBe(422);
    expect((await put(app, a.id, { allowedModels: 'x' })).status).toBe(422);
    expect((await put(app, a.id, { dataGuard: { on: 'yes' } })).status).toBe(422);
  });

  it('raising the budget above the default needs a confirm and is audited; lowering does not; a ceiling clamps (AC-9)', async () => {
    const { app, a } = await twoProjects({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '20' });
    expect((await put(app, a.id, { monthlyUsdCap: 50 })).status).toBe(409);
    expect((await put(app, a.id, { monthlyUsdCap: 10 })).status).toBe(200);
    const cap = async () => (await app.services.policies.effective({ scope: { kind: 'personal', id: 'owner' }, projectId: a.id })).monthlyUsdCap;
    expect(await cap()).toBe(10);
    expect((await put(app, a.id, { monthlyUsdCap: 50, confirmLoosen: true })).status).toBe(200);
    expect(await cap()).toBe(50);
    const rows = (await app.json<AuditResponse>('/api/audit?area=approvals')).body.rows;
    expect(rows.filter((r) => r.action === 'budget raised')).toHaveLength(1);
    await app.services.policies.put('scope', 'personal:owner', { monthlyUsdCap: 30 }, localOwner());
    expect(await cap()).toBe(30);
    expect((await app.json(`/api/projects/${a.id}/limits/monthlyUsdCap`, { method: 'DELETE' })).status).toBe(200);
    expect(await cap()).toBe(20);
  });

  it('refuses a session token, and a phone request (AC-20)', async () => {
    const { app, a } = await twoProjects();
    const token = app.sessions.tokens.issue({ sessionId: 's', projectId: a.id });
    expect((await app.request(`/api/projects/${a.id}/limits`, { method: 'PUT', token, body: { allowedModels: ['m1'] } })).status).toBe(403);
    const phone = await app.request(`/api/projects/${a.id}/limits`, { method: 'PUT', body: { allowedModels: ['m1'] }, headers: { 'x-forwarded-for': '100.64.0.2' } });
    expect(phone.status).toBe(403);
  });

  it('drops the project row when the project is removed (AC-16)', async () => {
    const { app, a, b } = await twoProjects();
    expect((await app.json(`/api/projects/${a.id}`, { method: 'DELETE' })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect(await app.services.policies.get('project', a.id)).toBeNull();
    expect(await app.services.policies.get('project', b.id)).not.toBeNull();
  });
});

describe('the budget a turn is held to', () => {
  it('follows the project value over the default, and a ceiling above clamps it', async () => {
    const spender = scriptedProvider('spender', async (ctx: TurnContext) => { ctx.emit({ kind: 'init', providerSessionId: 'sp-1' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 6 }); });
    const app = makeApp({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '5' }, [spender]);
    try {
      const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Roomy' } })).body.project;
      const start = () => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'spender', prompt: 'go' } });
      const spend = async () => { const id = (await start()).body.session.id; await waitFor(async () => !app.sessions.isActive(id)); };
      await spend();
      await waitFor(async () => (await start()).status === 409, 5_000);
      expect((await put(app, p.id, { monthlyUsdCap: 100, confirmLoosen: true })).status).toBe(200);
      await waitFor(async () => (await start()).status === 201, 5_000);
      await app.services.policies.put('scope', 'personal:owner', { monthlyUsdCap: 5 }, localOwner());
      await waitFor(async () => (await start()).status === 409, 5_000);
    } finally { await app.services.databases.close(); }
  }, 90_000);
});
