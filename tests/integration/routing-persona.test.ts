import { describe, expect, it } from 'vitest';
import type { PersonaResponse, Project, SessionResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { choice } from '../support/routing.ts';

const claude = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

const v2 = () => ({
  identity: { name: 'Writer', symbol: null, purpose: 'Writes.' },
  personality: { traits: { picks: ['careful'], other: [] }, thinking: null, tone: 'plain', language: 'auto', values: { picks: [], other: [] }, pushesBack: { picks: [], other: [] }, freeText: 'Plain.' },
  instructionsFile: null, profileId: 'claude', limits: { denies: [], budgetUsdPerMonth: null, ceiling: null }, next: null,
});

async function setup() {
  const app = makeApp({}, [claude]);
  app.services.routerDeps.choices = async () => [choice('claude', 'claude', 'claude-sonnet-5-5')];
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'P' } })).body.project;
  const persona = (await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2() })).body.persona;
  const start = () => app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, personaId: persona.id, prompt: 'what does the parser do?' } });
  const set = (executors: Record<string, unknown>) => app.json(`/api/routing/policy/personas/${persona.id}`, { method: 'PUT', body: { patch: { executors } } });
  return { app, start, set };
}

describe('a persona set to ERZA picks', () => {
  it('runs on its own agent by default, recorded as the person choice', async () => {
    const t = await setup();
    const r = (await t.start()).body.session.routing!;
    expect(r.reasonCodes).not.toContain('persona-min-tier');
    expect(r).toMatchObject({ chosen: 'claude', belowFloor: false });
  });

  it('is routed inside what it allows when turned on, and keeps its own agent when nothing meets its minimum tier', async () => {
    const t = await setup();
    expect((await t.set({ mode: 'routed', minTier: 'standard' })).status).toBe(200);
    const routed = (await t.start()).body.session.routing!;
    expect(routed.reasonCodes).toContain('persona-min-tier');
    expect(routed).toMatchObject({ tier: 'standard', picked: 'claude', floor: 'standard' });
    expect((await t.set({ mode: 'routed', minTier: 'strong' })).status).toBe(200);
    expect((await t.start()).body.session.routing).toMatchObject({ chosen: 'claude', floor: 'strong', belowFloor: true });
  }, 60_000);

  it('a persona patch cannot loosen anything, and a routed persona is audited like any policy change', async () => {
    const t = await setup();
    const loosen = await t.app.json(`/api/routing/policy/personas/x`, { method: 'PUT', body: { patch: { rules: [{ id: 'done-gate', on: false }] } } });
    expect(loosen.status).toBe(422);
    await t.set({ mode: 'routed' });
    expect(t.app.services.audit.snapshot({ area: 'agents' }).rows.some((r) => r.action === 'routing policy changed')).toBe(true);
  });
});
