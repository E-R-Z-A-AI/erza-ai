import { describe, expect, it } from 'vitest';
import type { CommandRulesResponse, Project, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

let script: string[] = [];
const outcomes: string[][] = [];

// Asks to run each command of the script as Claude's Bash tool does, with the full command beside the summary.
const runner = scriptedProvider('runner', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'runner-1' });
  const seen: string[] = [];
  for (const command of script) {
    const d: ApprovalDecision = await ctx.requestApproval('Bash', command, ctx.signal, undefined, { command });
    seen.push(d.allow ? 'allow' : 'deny');
  }
  outcomes.push(seen);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }, { value: 'plan', label: 'Plan', note: 'Scripted.' }] });

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const approvals = (r: SessionRecord) => r.events.filter((e): e is Approval => e.kind === 'approval');
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const pending = (app: TestApp, id: string, after = 0) => waitFor(async () => {
  const list = approvals(app.sessions.get(id)!);
  return list.find((e) => e.seq > after && e.state === 'pending' && !list.some((x) => x.approvalId === e.approvalId && x.state !== 'pending'));
}, 20_000);
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const start = async (app: TestApp, projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'runner', prompt: 'go' } })).body.session.id;
const decide = (app: TestApp, id: string, approvalId: string, decision: string) => app.json(`/api/sessions/${id}/approvals/${approvalId}`, { method: 'POST', body: { decision } });

// The person allows every command of the script, one session after another.
async function allowAll(app: TestApp, projectId: string, sessions: number, commands: string[]) {
  script = commands;
  for (let n = 0; n < sessions; n++) {
    const id = await start(app, projectId);
    let last = 0;
    for (let i = 0; i < commands.length; i++) {
      const asked = await pending(app, id, last);
      last = asked.seq;
      app.sessions.decide(id, asked.approvalId, 'allow');
    }
    await settled(app, id);
  }
}

describe('command rules', () => {
  it('offers a rule on the card once enough allows pile up, adds it with Allow always, then answers with it', async () => {
    const app = makeApp({ ACC_APPROVAL_SUGGEST_MIN: '3' }, [runner]);
    const p = await project(app);
    await allowAll(app, p.id, 3, ['npm  test']);
    expect((await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-rules`)).body).toEqual({ rules: [], suggestions: [{ pattern: 'npm test …', times: 3, sessions: 3 }] });

    script = ['npm test', 'npm test', 'npm test && rm -rf build'];
    const id = await start(app, p.id);
    const first = await pending(app, id);
    expect(first.suggest).toEqual({ pattern: 'npm test …', times: 3, sessions: 3 });
    expect((await decide(app, id, first.approvalId, 'allow-always')).status).toBe(200);
    const chain = await pending(app, id, first.seq);
    expect(chain.summary).toBe('npm test && rm -rf build');
    expect(chain.suggest).toBeUndefined();
    app.sessions.decide(id, chain.approvalId, 'deny');
    const r = await settled(app, id);
    expect(outcomes.at(-1)).toEqual(['allow', 'allow', 'deny']);
    const byRule = approvals(r).filter((e) => e.decidedBy === 'rule');
    expect(byRule).toHaveLength(1);
    expect(byRule[0]).toMatchObject({ state: 'allowed', reason: 'Allowed by your rule: npm test …' });

    const rows = app.services.audit.snapshot({ projectId: p.id, area: 'approvals' }).rows.filter((x) => x.sessionId === id || !x.sessionId).reverse();
    expect(rows.map((x) => [x.actor, x.action, x.outcome])).toContainEqual(['person', 'command rule added', 'added']);
    expect(rows.find((x) => x.outcome === 'allowed by your rule')).toMatchObject({ actor: 'app', detail: 'shell · Bash: npm test · Allowed by your rule: npm test …' });
    const state = (await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-rules`)).body;
    expect(state.rules).toMatchObject([{ pattern: 'npm test …', uses: 1 }]);
    expect(state.suggestions).toEqual([]);
  });

  it('answers before the tier policy, never a flagged command, and never in an unattended run', async () => {
    const app = makeApp({}, [runner]);
    const p = await project(app);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged' } } })).status).toBe(200);
    expect((await app.json(`/api/projects/${p.id}/command-rules`, { method: 'POST', body: { pattern: 'git push …' } })).status).toBe(201);
    script = ['git push origin main', 'git push --force'];
    const id = await start(app, p.id);
    const flagged = await pending(app, id);
    expect(flagged).toMatchObject({ summary: 'git push --force', danger: 'forces shared history' });
    app.sessions.decide(id, flagged.approvalId, 'deny');
    const r = await settled(app, id);
    expect(approvals(r).find((e) => e.summary === 'git push origin main')).toMatchObject({ state: 'allowed', decidedBy: 'rule' });

    script = ['git push origin main'];
    const run = app.sessions.create(app.registry.get(p.id)!, 'runner', 'go', 'plan', { unattended: true, scheduleId: 'sched-1', actor: 'app' });
    const u = await settled(app, run.id);
    expect(approvals(u).at(-1)).toMatchObject({ state: 'denied', decidedBy: 'unattended' });
  });

  it('refuses a dangerous rule, removes one, and keeps a declined suggestion declined', async () => {
    const app = makeApp({ ACC_APPROVAL_SUGGEST_MIN: '2' }, [runner]);
    const p = await project(app);
    const refused = await app.json<{ error: string }>(`/api/projects/${p.id}/command-rules`, { method: 'POST', body: { pattern: 'rm …' } });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/dangerous/);
    const added = (await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-rules`, { method: 'POST', body: { pattern: 'dotnet build …' } })).body.rules[0];
    expect(added).toMatchObject({ pattern: 'dotnet build …', uses: 0 });
    expect((await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-rules/${added.id}`, { method: 'DELETE' })).body.rules).toEqual([]);

    await allowAll(app, p.id, 2, ['git status']);
    expect((await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-rules`)).body.suggestions).toHaveLength(1);
    expect((await app.json<CommandRulesResponse>(`/api/projects/${p.id}/command-suggestions/declined`, { method: 'POST', body: { pattern: 'git status …' } })).body.suggestions).toEqual([]);
    script = ['git status'];
    const id = await start(app, p.id);
    const asked = await pending(app, id);
    expect(asked.suggest).toBeUndefined();
    app.sessions.decide(id, asked.approvalId, 'deny');
    await settled(app, id);
  });
});
