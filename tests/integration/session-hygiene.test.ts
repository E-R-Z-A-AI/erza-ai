import { afterAll, describe, expect, it } from 'vitest';
import type { SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const setup = async (run: (ctx: TurnContext) => Promise<void>, data = tempDir('hyg')) => {
  const app = makeApp({}, [scriptedProvider('claude', run)], data);
  const repo = plainRepo('hyg');
  dirs.push(repo);
  const projectId = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id;
  return { app, projectId, data };
};
const start = async (app: TestApp, projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go' } })).body.session.id;
const tools = (r: SessionRecord) => r.events.filter((e): e is Extract<SessionEvent, { kind: 'tool' }> => e.kind === 'tool' && e.phase === 'result');

describe('a step that never reported a result', () => {
  const dangling = (ok: boolean) => async (ctx: TurnContext) => {
    ctx.emit({ kind: 'tool', phase: 'call', toolId: 't1', name: 'Read', summary: 'a.txt' });
    if (!ok) throw new Error('boom');
    ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
  };

  it('is closed without an error when the session completed', async () => {
    const { app, projectId } = await setup(dangling(true));
    const id = await start(app, projectId);
    const r = await waitFor(async () => app.sessions.get(id)!.status === 'completed' && app.sessions.get(id)!);
    expect(tools(r)).toMatchObject([{ toolId: 't1', isError: false, output: 'No result was reported for this step.' }]);
  });

  it('is closed as an error when the session failed', async () => {
    const { app, projectId } = await setup(dangling(false));
    const id = await start(app, projectId);
    const r = await waitFor(async () => app.sessions.get(id)!.status === 'failed' && app.sessions.get(id)!);
    expect(tools(r)).toMatchObject([{ toolId: 't1', isError: true }]);
  });
});

describe('edits to one file', () => {
  it('with different input do not raise a stuck warning', async () => {
    const { app, projectId } = await setup(async (ctx) => {
      for (let i = 0; i < 6; i++) ctx.emit({ kind: 'tool', phase: 'call', toolId: `e${i}`, name: 'Edit', summary: 'a.ts', inputKey: `k${i}` });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
    });
    const id = await start(app, projectId);
    const r = await waitFor(async () => app.sessions.get(id)!.status === 'completed' && app.sessions.get(id)!);
    expect(r.events.some((e) => e.kind === 'status' && /stuck/.test(e.message ?? ''))).toBe(false);
  });
});

describe('a restart while a session was live', () => {
  it('stops it as interrupted, saves that, and expires its open approval', async () => {
    const first = await setup(async (ctx) => { await ctx.requestApproval('Write', 'a.txt', ctx.signal); });
    const id = await start(first.app, first.projectId);
    await waitFor(async () => first.app.sessions.get(id)!.status === 'awaiting-approval');
    const second = makeApp({}, [scriptedProvider('claude', async () => {})], first.data);
    const r = second.sessions.get(id)!;
    expect(r.status).toBe('interrupted');
    expect(r.events.at(-1)).toMatchObject({ kind: 'status', status: 'interrupted', message: 'ERZA restarted while this was running.' });
    expect(r.events.findLast((e) => e.kind === 'approval')).toMatchObject({ state: 'expired' });
    const third = makeApp({}, [scriptedProvider('claude', async () => {})], first.data);
    expect(third.sessions.get(id)!.events.filter((e) => e.kind === 'status' && e.status === 'interrupted')).toHaveLength(1);
  });
});
