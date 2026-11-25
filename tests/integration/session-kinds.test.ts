import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

let script: string[] = [];
const outcomes: string[][] = [];

// Offers each command for the session exactly as written, as Claude Code's adapter does.
const asker = scriptedProvider('kinds', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'kinds-1' });
  const seen: string[] = [];
  for (const command of script) {
    const d: ApprovalDecision = await ctx.requestApproval('Bash', command, ctx.signal, { keys: [`Bash(${command})`], covers: `this exact command: ${command}` }, { command, cwd: ctx.root });
    seen.push(d.allow ? `allow${d.scope ? `:${d.scope}` : ''}` : 'deny');
  }
  outcomes.push(seen);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }] });

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const of = (r: SessionRecord) => r.events.filter((e): e is Approval => e.kind === 'approval');
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const pending = (app: TestApp, id: string, after = 0) => waitFor(async () => {
  const list = of(app.sessions.get(id)!);
  return list.find((e) => e.seq > after && e.state === 'pending' && !list.some((x) => x.approvalId === e.approvalId && x.state !== 'pending'));
}, 20_000);
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `K${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const start = async (app: TestApp, projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'kinds', prompt: 'go' } })).body.session.id;

// Allows the first request for the session, then lets the rest run; the last one must ask again, and is denied.
async function grantFirst(commands: string[]) {
  const app = makeApp({}, [asker]);
  const p = await project(app);
  script = commands;
  const id = await start(app, p.id);
  const first = await pending(app, id);
  app.sessions.decide(id, first.approvalId, 'allow-session');
  const last = await pending(app, id, first.seq);
  app.sessions.decide(id, last.approvalId, 'deny');
  const r = await settled(app, id);
  return { first, last, record: r, seen: outcomes.at(-1)! };
}

describe('allowing for the session without asking again for the same kind', () => {
  it('covers later variants of a command with its program and subcommand, and nothing else', async () => {
    const { first, last, record, seen } = await grantFirst(['npm test', 'npm test -- --watch', 'npm run build']);
    expect(first).toMatchObject({ scope: 'session', reason: 'commands that start npm test … for the rest of this session' });
    expect(seen).toEqual(['allow:session', 'allow:session', 'deny']);
    expect(of(record).find((e) => e.summary === 'npm test -- --watch' && e.state === 'allowed')?.reason).toBe('Allowed for this session earlier in ERZA: commands that start npm test …');
    expect(last.summary).toBe('npm run build');
  });

  it('lets a recursive delete inside the project be allowed for the session, while one outside still asks', async () => {
    const { first, last, seen } = await grantFirst(['rm -rf dist', 'rm -rf build/cache', 'rm -rf ../outside']);
    expect(first).toMatchObject({ scope: 'session', danger: 'recursive delete' });
    expect(seen).toEqual(['allow:session', 'allow:session', 'deny']);
    expect(last).toMatchObject({ summary: 'rm -rf ../outside', danger: 'recursive delete' });
    expect(last.scope).toBeUndefined();
  });

  it('lets docker rm -f be allowed for the session, but not removing images', async () => {
    const { first, last, seen } = await grantFirst(['docker rm -f web', 'docker rm -f db', 'docker rmi -f web']);
    expect(first).toMatchObject({ scope: 'session', danger: 'removes containers' });
    expect(seen).toEqual(['allow:session', 'allow:session', 'deny']);
    expect(last).toMatchObject({ danger: 'removes containers or images' });
    expect(last.scope).toBeUndefined();
  });
});
