import { describe, expect, it } from 'vitest';
import type { Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { monthSpend } from '../../server/src/features/sessions/task-spend.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const paid = scriptedProvider('paid', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: `p-${Math.random().toString(36).slice(2)}` });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done', costUsd: 0.6 });
});
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const start = (app: TestApp, projectId: string) => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'paid', prompt: 'go' } });
const ended = (app: TestApp, id: string) => waitFor(async () => !app.sessions.isActive(id) && app.sessions.get(id), 20_000);

describe("a project's monthly budget", () => {
  it('lets turns start until the month has spent the cap, then refuses new sessions and continuing alike', async () => {
    const app = makeApp({ ACC_PROJECT_BUDGET_USD_PER_MONTH: '1' }, [paid]);
    const p = await project(app);
    const first = (await start(app, p.id)).body.session.id;
    await ended(app, first);
    const second = (await start(app, p.id)).body.session.id;
    await ended(app, second);

    const refused = await start(app, p.id);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/spent \$1\.20 of its \$1 monthly budget/);
    const again = await app.json(`/api/sessions/${first}/continue`, { method: 'POST', body: { prompt: 'more' } });
    expect(again.status).toBe(409);

    const other = await project(app);
    expect((await start(app, other.id)).status).toBe(201);
  });

  it('is off at 0, and counts only this month', async () => {
    const app = makeApp({}, [paid]);
    const p = await project(app);
    for (let i = 0; i < 3; i++) await ended(app, (await start(app, p.id)).body.session.id);
    expect((await start(app, p.id)).status).toBe(201);

    const at = (projectId: string, createdAt: string, cost: number) => ({ projectId, createdAt, events: [{ kind: 'result', costUsd: cost }] }) as unknown as SessionRecord;
    const now = new Date(2026, 10, 16, 12);
    expect(monthSpend([at('a', new Date(2026, 10, 2).toISOString(), 2), at('a', new Date(2026, 9, 30).toISOString(), 5)], now)).toBe(2);
  });
});
