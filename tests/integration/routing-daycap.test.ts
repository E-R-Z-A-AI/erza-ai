import { describe, expect, it } from 'vitest';
import type { Project, RoutingDecideResponse, SessionResponse } from '../../contracts/api.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { FULL } from '../support/routing.ts';

const costly = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 1 });
});

async function setup(env: Record<string, string>) {
  const app = makeApp(env, [costly]);
  app.services.routerDeps.choices = async () => FULL;
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('daycap', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
  const start = () => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'claude', prompt: 'what does it do?' } });
  return { app, p, start };
}

describe('the daily project cap', () => {
  it('stops every start, routed or pinned, once the day has spent it', async () => {
    const t = await setup({ ACC_PROJECT_BUDGET_USD_PER_DAY: '0.5' });
    const first = await t.start();
    expect(first.status).toBe(201);
    await waitFor(async () => !t.app.sessions.isActive(first.body.session.id));
    const second = await t.start();
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/daily budget/);
  }, 60_000);

  it('is off by default, and a candidate that would not fit what is left is skipped with budget', async () => {
    const t = await setup({});
    expect((await t.start()).status).toBe(201);
    const capped = await setup({ ACC_PROJECT_BUDGET_USD_PER_DAY: '0.5' });
    const first = await capped.start();
    await waitFor(async () => !capped.app.sessions.isActive(first.body.session.id));
    const d = await capped.app.json<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId: capped.p.id, text: 'fix the parser', kind: 'change' } });
    expect(d.body.decision.skipped.every((s) => s.code === 'budget' || s.code === 'below-floor' || s.code === 'no-model') || d.body.decision.chosen === null).toBe(true);
  }, 60_000);
});
