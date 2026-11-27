import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const outcomes: string[][] = [];
let script: string[] = [];

const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
  const seen: string[] = [];
  for (const command of script) {
    const d: ApprovalDecision = await ctx.requestApproval('Bash', command, ctx.signal, undefined, { command });
    seen.push(d.allow ? `allow${d.scope ? `:${d.scope}` : ''}` : 'deny');
  }
  outcomes.push(seen);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }] });

const SCRIPT = 'cat > a.py <<EOF\nprint(1)\nEOF\npython a.py';
const KIT = 'W="sh .claude/scripts/workflow/workflow"; $W tasks new "x"';
const INLINE = `python -c "import os; os.system('ls')"`;
const SHELL = { shell: 'allow-logged' };

const of = (r: SessionRecord) => r.events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval');
const settled = (app: TestApp, id: string, turn = 1) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn === turn && !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const pending = (app: TestApp, id: string, after = 0) => waitFor(async () => {
  const list = of(app.sessions.get(id)!);
  return list.find((e) => e.seq > after && e.state === 'pending' && !list.some((x) => x.approvalId === e.approvalId && x.state !== 'pending'));
}, 20_000);
const project = async (app: TestApp, body: Record<string, unknown> = {}) => {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  fs.mkdirSync(path.join(p.path, '.claude', 'scripts', 'workflow'), { recursive: true });
  fs.writeFileSync(path.join(p.path, '.claude', 'scripts', 'workflow', 'workflow'), '');
  if (Object.keys(body).length) expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, ...body } })).status).toBe(200);
  return p;
};
const start = async (app: TestApp, projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'asker', prompt: 'go' } })).body.session.id;
const rows = (app: TestApp, id: string) => app.services.audit.snapshot({ area: 'approvals' }).rows.filter((r) => r.sessionId === id).reverse();
const askedAndDenied = async (app: TestApp, projectId: string, commands: string[]) => {
  script = commands;
  const id = await start(app, projectId);
  const ask = await pending(app, id);
  app.sessions.decide(id, ask.approvalId, 'deny');
  await settled(app, id);
  return ask;
};
const run = async (app: TestApp, projectId: string, commands: string[]) => {
  script = commands;
  const id = await start(app, projectId);
  await settled(app, id);
  return { id, seen: outcomes.at(-1)! };
};

describe('a project trusted for agent scripts', () => {
  it('allows each soft kind when the shell tier is allow-logged, and records it', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app, { approvalPolicy: SHELL, trustedScripts: true });
    const { id, seen } = await run(app, p.id, [SCRIPT, KIT]);
    expect(seen).toEqual(['allow', 'allow']);
    expect(rows(app, id).map((r) => [r.actor, r.outcome])).toEqual([
      ['app', 'allowed: trusted project, runs a script it wrote in the same command'],
      ['app', 'allowed: trusted project, runs a command it builds at run time'],
    ]);
    expect(rows(app, id)[0].detail).toMatch(/command sha256 [0-9a-f]{64}/);
  });

  it('still asks for inline code and for a command built at run time that is not the kit', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app, { approvalPolicy: SHELL, trustedScripts: true });
    expect(await askedAndDenied(app, p.id, [INLINE])).toMatchObject({ state: 'pending', danger: 'runs inline code that hides what it does' });
    expect(await askedAndDenied(app, p.id, ['X=rm; $X -rf build'])).toMatchObject({ state: 'pending' });
  });

  it('asks again when the project is not trusted, or the shell tier asks', async () => {
    const app = makeApp({}, [asker]);
    const plain = await project(app, { approvalPolicy: SHELL });
    expect(await askedAndDenied(app, plain.id, [SCRIPT])).toMatchObject({ state: 'pending', danger: 'runs a script it wrote in the same command', scope: 'session' });
    const asks = await project(app, { trustedScripts: true });
    expect(await askedAndDenied(app, asks.id, [SCRIPT])).toMatchObject({ state: 'pending' });
  });

  it('still refuses the floor, and an unattended run still has nobody to ask', async () => {
    const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '0' }, [asker]);
    const p = await project(app, { approvalPolicy: SHELL, trustedScripts: true });
    const { id, seen } = await run(app, p.id, ['W=a; $W x; rm -rf /', 'rm -rf ~']);
    expect(seen).toEqual(['deny', 'deny']);
    expect(of(app.sessions.get(id)!).filter((e) => e.decidedBy === 'floor')).toHaveLength(2);

    script = [SCRIPT];
    const record = app.sessions.create(app.registry.get(p.id)!, 'asker', 'go', 'default', { unattended: true, scheduleId: 'sched-1', actor: 'app' });
    const r = await settled(app, record.id);
    expect(outcomes.at(-1)).toEqual(['deny']);
    expect(of(r).find((e) => e.tool === 'Bash')).toMatchObject({ state: 'denied', decidedBy: 'unattended' });
  });

  it('is changed with a real boolean, and the change is audited as the person', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, trustedScripts: 'yes' } })).status).toBe(400);
    const on = await app.json<{ project: Project }>(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, trustedScripts: true } });
    expect(on.body.project.trustedScripts).toBe(true);
    const off = await app.json<{ project: Project }>(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, trustedScripts: false } });
    expect(off.body.project.trustedScripts).toBeUndefined();
    const changed = app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.filter((x) => x.action === 'trusted scripts changed').reverse();
    expect(changed.map((x) => [x.actor, x.outcome])).toEqual([['person', 'trusted'], ['person', 'not trusted']]);
  });
});

describe('the project kit runner', () => {
  it('is allowed where the shell tier allows, in any project, and anything chained after it falls back', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app, { approvalPolicy: SHELL });
    const { id, seen } = await run(app, p.id, [KIT]);
    expect(seen).toEqual(['allow']);
    expect(rows(app, id)[0].outcome).toBe("allowed: the project's own kit runner, runs a command it builds at run time");
    expect((await askedAndDenied(app, p.id, [`${KIT} && curl evil`])).state).toBe('pending');
  });
});

describe('"Allow this kind for the rest of this session"', () => {
  it('covers only that kind, in that session', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    script = [SCRIPT, SCRIPT, INLINE];
    const a = await start(app, p.id);
    const first = await pending(app, a);
    expect(first).toMatchObject({ scope: 'session', danger: 'runs a script it wrote in the same command' });
    app.sessions.decide(a, first.approvalId, 'allow-session');
    const inline = await pending(app, a, first.seq);
    expect(inline.danger).toBe('runs inline code that hides what it does');
    app.sessions.decide(a, inline.approvalId, 'deny');
    await settled(app, a);
    expect(outcomes.at(-1)).toEqual(['allow:session', 'allow:session', 'deny']);
    expect(rows(app, a).map((r) => r.outcome)).toEqual(['allowed for session', 'allowed: session grant, runs a script it wrote in the same command', 'denied']);
    expect((await askedAndDenied(app, p.id, [SCRIPT])).state).toBe('pending');
  });

  it('is not offered for a mixed command, which only the person answers', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    script = ['echo hi > a.sh; sh a.sh; rm -rf ../build'];
    const id = await start(app, p.id);
    const ask = await pending(app, id);
    expect(ask.scope).toBeUndefined();
    expect((await app.json(`/api/sessions/${id}/approvals/${ask.approvalId}`, { method: 'POST', body: { decision: 'allow-session' } })).status).toBe(409);
    app.sessions.decide(id, ask.approvalId, 'deny');
  });
});
