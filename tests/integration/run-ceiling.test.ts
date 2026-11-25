import { passEnv } from '../support/pass-env.ts';
import { describe, expect, it, vi } from 'vitest';
import type { AuditResponse, InboxResponse, Project, RunCeiling, SchedulesResponse, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { createClaudeProvider, mapClaudeMessage } from '../../server/src/features/sessions/providers/claude.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    sdk.options.push(options);
    return { interrupt: async () => {}, async *[Symbol.asyncIterator]() {} };
  },
}));

type Behaviour = 'pass' | 'steps' | 'hang';
const script = { behaviour: 'pass' as Behaviour, seen: [] as TurnContext[] };
const runner = scriptedProvider('runner', async (ctx) => {
  script.seen.push(ctx);
  ctx.emit({ kind: 'init', providerSessionId: `r-${script.seen.length}` });
  if (script.behaviour === 'hang') { await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve())); return; }
  if (script.behaviour === 'steps') { ctx.emit({ kind: 'result', ok: false, subtype: 'error_max_turns', limit: 'turns', turns: 30 }); return; }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' });
}, { modes: [{ value: 'default', label: 'Default', note: '' }, { value: 'plan', label: 'Plan', note: '' }] });

const NONE: RunCeiling = { minutes: null, turns: null, budgetUsd: null };
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const ended = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return !app.sessions.isActive(id) && r; }, 20_000);
const lastStatus = (r: SessionRecord) => r.events.findLast((e) => e.kind === 'status');

describe('the ceiling on runs nobody watches', () => {
  it('reaches the provider for scheduled runs and team members, and not for a session the person watches', async () => {
    script.behaviour = 'pass';
    const app = makeApp({}, [runner]);
    const p = await project(app);
    const attended = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'runner', prompt: 'go' } })).body.session.id;
    await ended(app, attended);
    expect(script.seen.at(-1)!.ceiling).toBeUndefined();

    const scheduled = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', 'plan', { unattended: true, scheduleId: 's1', actor: 'app' });
    await ended(app, scheduled.id);
    expect(script.seen.at(-1)!.ceiling).toEqual({ minutes: 30, turns: 50, budgetUsd: 5 });

    const child = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', undefined, { parentId: attended, teamTaskId: 'task-1', actor: 'agent' });
    await ended(app, child.id);
    expect(script.seen.at(-1)!.ceiling).toEqual({ minutes: 30, turns: 50, budgetUsd: 5 });

    // The person's Continue is attended again.
    app.sessions.continue(scheduled.id, 'again');
    await waitFor(async () => app.sessions.get(scheduled.id)!.turn === 2 && !app.sessions.isActive(scheduled.id));
    expect(script.seen.at(-1)!.ceiling).toBeUndefined();
  });

  it('becomes Claude Code\'s maxTurns and maxBudgetUsd, and its limit results read as a limit', async () => {
    const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 1000, summaryChars: 200 }, listTimeoutMs: 1000, stopGraceMs: 1000 });
    const ctx = { root: process.cwd(), prompt: 'go', mode: 'default', resume: null, mcpServers: [], signal: new AbortController().signal, emit: () => {}, requestApproval: async () => ({ allow: false, reason: '' }) } as TurnContext;
    await claude.runTurn({ ...ctx, ceiling: { minutes: 30, turns: 50, budgetUsd: 5 } });
    expect(sdk.options.at(-1)).toMatchObject({ maxTurns: 50, maxBudgetUsd: 5 });
    await claude.runTurn(ctx);
    expect(sdk.options.at(-1)).not.toHaveProperty('maxTurns');
    expect(sdk.options.at(-1)).not.toHaveProperty('maxBudgetUsd');
    const limits = { outputChars: 1000, summaryChars: 200 };
    expect(mapClaudeMessage({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 50, errors: [] }, limits)[0]).toMatchObject({ ok: false, limit: 'turns' });
    expect(mapClaudeMessage({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, errors: [] }, limits)[0]).toMatchObject({ ok: false, limit: 'budget' });
    expect(mapClaudeMessage({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'] }, limits)[0]).not.toHaveProperty('limit');
  });

  it('ends a run that reaches its steps as limited, not failed', async () => {
    script.behaviour = 'steps';
    const app = makeApp({}, [runner]);
    const p = await project(app);
    const r = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', 'plan', { unattended: true, scheduleId: 's1', actor: 'app', ceiling: { ...NONE, turns: 30 } });
    const done = await ended(app, r.id);
    expect(done.status).toBe('limited');
    expect(lastStatus(done)).toMatchObject({ status: 'limited', message: 'Stopped: reached its limit of 30 steps.' });
    expect(app.sessions.list(p.id).find((s) => s.id === r.id)!.failure).toBe('Stopped: reached its limit of 30 steps.');
  });

  it('cancels a run at its time limit through the cancel path, as limited', async () => {
    script.behaviour = 'hang';
    const app = makeApp({}, [runner]);
    const p = await project(app);
    const r = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', 'plan', { unattended: true, scheduleId: 's1', actor: 'app', ceiling: { ...NONE, minutes: 0.005 } });
    const done = await ended(app, r.id);
    expect(done.status).toBe('limited');
    expect(lastStatus(done)).toMatchObject({ message: 'Stopped: reached its limit of 0.005 minutes.' });
    const rows = (await app.json<AuditResponse>(`/api/audit?area=sessions&projectId=${p.id}`)).body.rows;
    expect(rows.find((x) => x.action === 'session cancelled' && x.sessionId === r.id)).toMatchObject({ actor: 'app', detail: expect.stringContaining('Reached its time limit of 0.005 minutes') });
  });

  it('does not stop a run at once when its time limit is longer than a timer can count', async () => {
    script.behaviour = 'hang';
    const app = makeApp({}, [runner]);
    const p = await project(app);
    const r = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', 'plan', { unattended: true, scheduleId: 's1', actor: 'app', ceiling: { ...NONE, minutes: 1e9 } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(['starting', 'running']).toContain(app.sessions.get(r.id)!.status);
    app.sessions.cancel(r.id);
    await ended(app, r.id);
  });

  it('can be set for attended sessions by configuration, and a limited one is in the Inbox', async () => {
    script.behaviour = 'steps';
    const app = makeApp({ ACC_ATTENDED_MAX_TURNS: '3' }, [runner]);
    const p = await project(app);
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'runner', prompt: 'go' } })).body.session.id;
    await ended(app, id);
    expect(script.seen.at(-1)!.ceiling).toEqual({ minutes: null, turns: 3, budgetUsd: null });
    const inbox = (await app.json<InboxResponse>('/api/inbox')).body;
    expect(inbox.items.find((i) => i.kind === 'session' && i.open.sessionId === id)).toMatchObject({ tone: 'warn', detail: expect.stringContaining('Stopped: reached its limit of 3 steps.') });
  });
});

describe('a schedule\'s own ceiling', () => {
  it('is kept within the configured maximum, reaches the run, and a limit stop is history and Inbox but not a failure', async () => {
    script.behaviour = 'steps';
    const app = makeApp({ ACC_SCHEDULE_MAX_TURNS: '100' }, [runner]);
    const p = await project(app);
    const base = { projectId: p.id, providerId: 'runner', title: 'Nightly', prompt: 'look', cadence: { kind: 'interval', hours: 1 } };
    expect((await app.json('/api/schedules', { method: 'POST', body: { ...base, ceiling: { minutes: 0 } } })).status).toBe(400);
    const created = await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { ...base, ceiling: { minutes: 10, turns: 9999 } } });
    expect(created.status).toBe(201);
    const schedule = created.body.schedules[0];
    expect(schedule.ceiling).toEqual({ minutes: 10, turns: 100 });
    expect(created.body.limits.ceiling).toMatchObject({ minutes: 30, turns: 50, maxTurns: 100 });

    expect((await app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' })).status).toBe(202);
    const run = await waitFor(async () => app.sessions.list(p.id).find((s) => s.scheduleId === schedule.id));
    await ended(app, run.id);
    expect(script.seen.at(-1)!.ceiling).toEqual({ minutes: 10, turns: 100, budgetUsd: 5 });
    await app.services.schedules.tick(scheduleEnv(app.services));
    const view = (await app.json<SchedulesResponse>('/api/schedules')).body.schedules[0];
    expect(view.runs[0]).toMatchObject({ outcome: 'limited', summary: 'Stopped: reached its limit of 100 steps.', sessionId: run.id });
    expect(view.consecutiveFailures).toBe(0);
    expect(view.trust).toBeNull();
    const inbox = (await app.json<InboxResponse>('/api/inbox')).body;
    expect(inbox.items.find((i) => i.kind === 'schedule')).toMatchObject({ title: '“Nightly” stopped at its limit', tone: 'warn', open: { sessionId: run.id } });

    // Cleared, the configured ceiling applies again.
    const cleared = await app.json<SchedulesResponse>(`/api/schedules/${schedule.id}`, { method: 'PATCH', body: { ceiling: null } });
    expect(cleared.body.schedules[0].ceiling).toBeUndefined();
  });
});
