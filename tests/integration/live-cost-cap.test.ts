import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const MODEL = 'claude-fable-5';
const streamer = scriptedProvider('streamer', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'st-1', model: MODEL });
  for (let i = 0; i < 20 && !ctx.signal.aborted; i++) {
    ctx.reportUsage?.(`m${i}`, MODEL, { input_tokens: 0, output_tokens: 20_000 });
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!ctx.signal.aborted) ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 20 });
});

describe('a cap applied mid-turn from the live estimate', () => {
  it('stops the turn once spent plus the estimate crosses the project month, and audits it', async () => {
    const app = makeApp({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '3' }, [streamer]);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Live' } })).body.project;
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'streamer', prompt: 'go' } })).body.session.id;
    await waitFor(async () => !app.sessions.isActive(id) && app.sessions.get(id), 20_000);
    const r = app.sessions.get(id)!;
    expect(r.status).toBe('limited');
    expect(r.events.some((e) => e.kind === 'cost' && (e.estimateUsd ?? 0) > 0)).toBe(true);
    expect(r.events.some((e) => e.kind === 'result')).toBe(false);
    const stop = r.events.findLast((e) => e.kind === 'status' && e.status === 'limited');
    expect(JSON.stringify(stop)).toMatch(/monthly budget.*estimate/);
    expect(r.liveCostUsd).toBeUndefined();
  });

  it('still enforces the cap when the model has no price, at the dearest catalog rate', async () => {
    const unpriced = scriptedProvider('unpriced', async (ctx: TurnContext) => {
      ctx.emit({ kind: 'init', providerSessionId: 'un-1' });
      ctx.reportUsage?.('m1', 'no-such-model', { input_tokens: 1_000_000, output_tokens: 1_000_000 });
      await new Promise((r) => setTimeout(r, 100));
      if (ctx.signal.aborted) return;
      ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 1 });
    });
    const app = makeApp({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '0.5' }, [unpriced]);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Blind' } })).body.project;
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'unpriced', prompt: 'go' } })).body.session.id;
    await waitFor(async () => !app.sessions.isActive(id) && app.sessions.get(id), 20_000);
    const r = app.sessions.get(id)!;
    expect(r.status).toBe('limited');
    expect(r.events.find((e) => e.kind === 'cost')?.estimateUsd).toBeGreaterThan(0.5);
  });
});
