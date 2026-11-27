import { describe, expect, it } from 'vitest';
import type { InboxResponse, Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

type Step = { floor?: boolean; tool: string; summary?: string };
let plan: Step[] = [];
const answers: string[][] = [];
const prober = scriptedProvider('prober', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'prober-1' });
  const seen: string[] = [];
  answers.push(seen);
  for (const step of plan) {
    if (ctx.signal.aborted) { seen.push('stopped'); break; }
    if (step.floor) seen.push(ctx.floor?.(step.tool, step.summary ?? step.tool) ? 'refused' : 'passed');
    else seen.push((await ctx.requestApproval(step.tool, step.summary ?? step.tool, ctx.signal)).allow ? 'allow' : 'deny');
  }
  if (!ctx.signal.aborted) ctx.emit({ kind: 'result', ok: true, subtype: 'success', context: { used: 95_000, window: 100_000 } });
});

// Every tier allowed and logged by the project, so only the stored policy can deny.
const project = async (app: TestApp, name = 'Guarded') => {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name } })).body.project;
  expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' } } })).status).toBe(200);
  return p;
};
const owner = { id: 'owner', kind: 'person' as const, instance: 'local' };
const ended = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id); return r && !app.sessions.isActive(id) ? r : null; }, 20_000) as Promise<SessionRecord>;

describe('guards read the effective policy (AC-3)', () => {
  it('a project policy denies a tier the settings allow, on the floor and when asked', async () => {
    const app = makeApp({}, [prober]);
    const p = await project(app);
    try {
      await app.services.policies.put('project', p.id, { deniedTiers: ['shell'] }, owner);
      plan = [{ tool: 'Bash', summary: 'ls' }, { floor: true, tool: 'Bash', summary: 'ls' }, { tool: 'Read', summary: 'README.md' }];
      const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'prober', prompt: 'go' } })).body.session.id;
      await ended(app, id);
      expect(answers.at(-1)).toEqual(['deny', 'refused', 'allow']);
    } finally { await app.services.databases.close(); }
  }, 60_000);

  it('a policy that cannot be read keeps the turn from starting, and says why', async () => {
    const app = makeApp({}, [prober]);
    const p = await project(app, 'Unreadable');
    app.sessions.usePolicy(async () => { throw new Error('database unreachable'); });
    plan = [{ tool: 'Bash' }];
    const before = answers.length;
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'prober', prompt: 'go' } })).body.session.id;
    const r = await ended(app, id);
    expect(r.status).toBe('failed');
    expect(r.events.some((e) => e.kind === 'error' && e.message.includes('could not read the policy') && e.message.includes('database unreachable'))).toBe(true);
    expect(answers.length).toBe(before);
  });
});

describe('the refusal breaker (AC-7)', () => {
  it('stops the turn at the setting, says so in the Inbox, and an unattended run is not continued by itself', async () => {
    const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '3', ACC_HANDOFF_AUTO: '1', ACC_HANDOFF_AT: '0.5' }, [prober]);
    const p = await project(app, 'Breaker');
    plan = [{ floor: true, tool: 'Bash', summary: 'rm -rf /' }, { floor: true, tool: 'Bash', summary: 'rm -rf /' }, { floor: true, tool: 'Bash', summary: 'rm -rf /' }, { tool: 'Read', summary: 'README.md' }];
    const interactive = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'prober', prompt: 'go' } })).body.session.id;
    const r = await ended(app, interactive);
    expect(answers.at(-1)).toEqual(['refused', 'refused', 'refused', 'stopped']);
    expect(r.status).toBe('limited');
    expect(r.breaker).toBe(true);
    const inbox = (await app.json<InboxResponse>('/api/inbox')).body;
    expect(inbox.items.filter((i) => JSON.stringify(i).includes(interactive)).map((i) => i.detail).join(' ')).toMatch(/refused 3 calls/);

    const unattended = app.sessions.create(app.registry.get(p.id)!, 'prober', 'go', 'default', { unattended: true, scheduleId: 'nightly', actor: 'app' });
    const u = await ended(app, unattended.id);
    expect(u.status).toBe('limited');
    expect(u.breaker).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(app.sessions.get(unattended.id)?.handoffTo).toBeUndefined();
    expect(app.services.audit.kept().some((row) => row.action === 'turn stopped by the refusal breaker' && row.sessionId === unattended.id)).toBe(true);
  });
});
