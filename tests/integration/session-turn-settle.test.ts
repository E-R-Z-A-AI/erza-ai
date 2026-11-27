import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const done = async (ctx: { emit: (e: never) => void }) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p-1', model: 'm' } as never);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' } as never);
};
const setup = async () => {
  const app = makeApp({}, [scriptedProvider('claude', done)], tempDir('settle'));
  const repo = plainRepo('settle');
  dirs.push(repo);
  const projectId = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } })).body.project.id;
  const settled: SessionRecord[] = [];
  app.sessions.onTurnSettled((r) => settled.push(r));
  const start = async () => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go' } })).body.session.id;
  return { app, repo, settled, start };
};

describe('a turn that fails before the runtime starts', () => {
  it('still settles: listeners run and the session ends failed', async () => {
    const w = await setup();
    const id = await w.start();
    await waitFor(async () => w.app.sessions.get(id)!.status === 'completed');
    fs.rmSync(w.repo, { recursive: true, force: true });
    w.settled.length = 0;
    w.app.sessions.continue(id, 'again');
    const r = await waitFor(async () => w.app.sessions.get(id)!.status === 'failed' && w.app.sessions.get(id)!);
    await waitFor(async () => w.settled.some((s) => s.id === id && s.status === 'failed'));
    expect(r.events.some((e) => e.kind === 'error')).toBe(true);
  }, 30_000);

  it('settles to failed, revokes nothing it never issued, when a step before the runtime throws', async () => {
    const w = await setup();
    (w.app.sessions as unknown as { tokens: { issue: () => never } }).tokens.issue = () => { throw new Error('token store down'); };
    const id = await w.start();
    const r = await waitFor(async () => w.app.sessions.get(id)!.status === 'failed' && w.app.sessions.get(id)!);
    expect(r.events.some((e) => e.kind === 'error' && /token store down/.test(e.message))).toBe(true);
    await waitFor(async () => w.settled.some((s) => s.id === id));
  }, 30_000);
});

describe('continue', () => {
  it("honours the project's model policy as create does", async () => {
    const w = await setup();
    const id = await w.start();
    await waitFor(async () => w.app.sessions.get(id)!.status === 'completed');
    w.app.sessions.useModelGate(() => 'This project does not allow that model.');
    expect(() => w.app.sessions.continue(id, 'again')).toThrow(/does not allow that model/);
  }, 30_000);
});
