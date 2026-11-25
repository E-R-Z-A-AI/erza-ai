import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const spender = scriptedProvider('spender', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'sp-1' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 6 });
});
const owner = { id: 'owner', kind: 'person' as const, instance: 'local' };

describe('the monthly cap from the effective policy (B4, AC-3)', () => {
  it('a stored project policy stops new turns once the month is spent, and the setting can only lower it', async () => {
    const app = makeApp({}, [spender]);
    try {
      const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Capped' } })).body.project;
      const start = () => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'spender', prompt: 'go' } });
      const first = (await start()).body.session.id;
      await waitFor(async () => !app.sessions.isActive(first));

      expect((await start()).status).toBe(201);
      await app.services.policies.put('project', p.id, { monthlyUsdCap: 5 }, owner);
      await waitFor(async () => (await start()).status === 409, 5_000);
      expect((await start()).body.error).toMatch(/monthly budget/);

      app.config.projectBudgetUsdPerMonth = 1_000;
      expect((await start()).status).toBe(409);
      await app.services.policies.remove('project', p.id);
      await waitFor(async () => (await start()).status === 201, 5_000);
    } finally { await app.services.databases.close(); }
  }, 60_000);

  it('allowed models: a listed model starts, another or an unnamed one is refused with the list', async () => {
    const app = makeApp({}, [spender]);
    try {
      const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Models' } })).body.project;
      const start = (model?: string) => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'spender', prompt: 'go', ...(model ? { model } : {}) } });
      await app.services.policies.put('project', p.id, { allowedModels: ['model-ok'] }, owner);
      await waitFor(async () => (await start()).status === 409, 5_000);
      expect((await start()).body.error).toMatch(/allows only model-ok; choose one/);
      expect((await start('model-other')).body.error).toMatch(/does not allow model-other; it allows model-ok/);
      expect((await start('model-ok')).status).toBe(201);
    } finally { await app.services.databases.close(); }
  }, 60_000);
});
