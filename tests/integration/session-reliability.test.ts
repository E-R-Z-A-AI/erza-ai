import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArtifactsResponse, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import type { ProviderAdapter, SessionSkill, TurnContext } from '../../server/src/features/sessions/index.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const repo = () => { const r = plainRepo('rel'); dirs.push(r); return r; };
const register = async (app: TestApp, folder: string) => (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder } })).body.project.id;
const get = (app: TestApp, id: string) => app.sessions.get(id)!;
const settled = (app: TestApp, id: string, turn = 1) => waitFor(async () => { const r = get(app, id); return r.turn === turn && !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const pending = (app: TestApp, id: string) => waitFor(async () => {
  const r = get(app, id);
  return of(r, 'approval').findLast((e) => e.state === 'pending' && !of(r, 'approval').some((x) => x.approvalId === e.approvalId && x.state !== 'pending'));
}, 20_000);
const done = (ctx: TurnContext) => ctx.emit({ kind: 'result', ok: true, subtype: 'success' });

describe('allow for this session', () => {
  // Asks to run one command twice per turn, offering a session grant keyed by the command.
  const asker = scriptedProvider('asker', async (ctx) => {
    ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
    for (const n of [1, 2]) {
      const d = await ctx.requestApproval('Bash', 'npm test', ctx.signal, { keys: ['Bash(npm test)'], covers: 'this exact command' });
      ctx.emit({ kind: 'text', text: `call ${n}: ${d.allow ? d.scope : 'denied'}` });
    }
    const other = await ctx.requestApproval('Write', 'a.txt', ctx.signal);
    ctx.emit({ kind: 'text', text: `write: ${other.allow ? other.scope : 'denied'}` });
    done(ctx);
  });

  it('is a choice the person makes, is recorded each time it applies, holds across turns, and stays in its own session', async () => {
    const app = makeApp({}, [asker]);
    const a = await register(app, repo());
    const b = await register(app, repo());
    const start = async (projectId: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'asker', prompt: 'go' } })).body.session.id;
    const one = await start(a);
    const two = await start(b);

    const first = await pending(app, one);
    expect(first).toMatchObject({ tool: 'Bash', scope: 'session', reason: 'this exact command' });
    expect((await app.json(`/api/sessions/${one}/approvals/${first.approvalId}`, { method: 'POST', body: { decision: 'always' } })).status).toBe(400);
    expect((await app.json(`/api/sessions/${one}/approvals/${first.approvalId}`, { method: 'POST', body: { decision: 'allow-session' } })).status).toBe(200);
    const write = await waitFor(async () => { const p = await pending(app, one); return p.tool === 'Write' && p; });
    expect(write.scope).toBeUndefined();
    expect((await app.json(`/api/sessions/${one}/approvals/${write.approvalId}`, { method: 'POST', body: { decision: 'allow-session' } })).status).toBe(409);
    app.sessions.decide(one, write.approvalId, 'allow');
    const s1 = await settled(app, one);
    expect(of(s1, 'text').map((t) => t.text)).toEqual(['call 1: session', 'call 2: session', 'write: once']);
    const allowed = of(s1, 'approval').filter((e) => e.state === 'allowed');
    expect(allowed.map((e) => [e.tool, e.scope])).toEqual([['Bash', 'session'], ['Bash', 'session'], ['Write', 'once']]);
    expect(allowed[1].reason).toMatch(/earlier/);

    // The other session, in another project, was granted nothing.
    const other = await pending(app, two);
    expect(other.tool).toBe('Bash');
    app.sessions.cancel(two);

    app.sessions.continue(one, 'again');
    const next = await waitFor(async () => { const p = await pending(app, one); return p.turn === 2 && p; });
    expect(next.tool).toBe('Write');
    expect(of(get(app, one), 'approval').filter((e) => e.turn === 2 && e.tool === 'Bash').map((e) => e.state)).toEqual(['allowed', 'allowed']);
    app.sessions.decide(one, next.approvalId, 'deny');
    expect(of(await settled(app, one, 2), 'text').slice(-3).map((t) => t.text)).toEqual(['call 1: session', 'call 2: session', 'write: denied']);
  });
});

describe('the skills chosen for a session', () => {
  const skill = (id: string, scope: SessionSkill['scope']): SessionSkill => ({ id, name: `${id}-skill`, description: '', path: `/skills/${id}/SKILL.md`, scope, collection: 'kit' });
  const seen: { prompt: string; skills: SessionSkill[] | undefined }[] = [];
  const record = async (ctx: TurnContext) => { seen.push({ prompt: ctx.prompt, skills: ctx.skills }); ctx.emit({ kind: 'init', providerSessionId: 'sk-1' }); done(ctx); };
  const native: ProviderAdapter = { ...scriptedProvider('native', record, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, skillAllowlist: true } }), nativeSkillName: (s) => (s.scope === 'plugin' ? `kit:${s.id}` : null) };
  const listing = scriptedProvider('listing', record, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, skillAllowlist: false } });

  it('reach every turn of the session, by name where the runtime can be limited and in the request otherwise', async () => {
    const app = makeApp({}, [native, listing]);
    const project = app.registry.get(await register(app, repo()))!;
    seen.length = 0;
    const chosen = [skill('a', 'plugin'), skill('b', 'user')];
    const id = app.sessions.create(project, 'native', 'do it', undefined, { preamble: 'CONTEXT', skills: chosen }).id;
    const s = await settled(app, id);
    expect(s.capabilities).toMatchObject({ skillsRestricted: true, skills: [{ id: 'a', how: 'native' }, { id: 'b', how: 'listed', path: '/skills/b/SKILL.md' }] });
    expect(seen[0].skills).toEqual(chosen);
    expect(seen[0].prompt).toMatch(/^CONTEXT\n\nSkills chosen for this session\..*\n- b-skill: no description \(instructions: \/skills\/b\/SKILL\.md\)\n\ndo it$/s);
    expect(seen[0].prompt).not.toContain('a-skill');

    app.sessions.continue(id, 'more');
    await settled(app, id, 2);
    expect(seen[1]).toEqual({ prompt: 'more', skills: chosen });

    const none = app.sessions.create(project, 'native', 'bare', undefined, { skills: [] }).id;
    expect((await settled(app, none)).capabilities).toMatchObject({ skills: [], skillsRestricted: true });
    expect(seen[2]).toEqual({ prompt: 'bare', skills: [] });

    const unlimited = app.sessions.create(project, 'listing', 'plain', undefined, { skills: [skill('a', 'plugin')] }).id;
    expect((await settled(app, unlimited)).capabilities).toMatchObject({ skillsRestricted: false, skills: [{ id: 'a', how: 'listed' }] });

    const post = (body: Record<string, unknown>) => app.json('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'native', prompt: 'x', ...body } });
    expect((await post({ skills: 'tdd' })).status).toBe(400);
    expect((await post({ skills: [1] })).status).toBe(400);
    expect((await post({ stage: 'ship' })).status).toBe(400);

    const untouched = app.sessions.create(project, 'native', 'own discovery').id;
    await settled(app, untouched);
    expect(seen.at(-1)).toEqual({ prompt: 'own discovery', skills: undefined });
    expect(get(app, untouched).capabilities).toBeUndefined();
  });
});

describe('shutdown', () => {
  const obedient = scriptedProvider('obedient', async (ctx) => {
    ctx.emit({ kind: 'init', providerSessionId: 'ob-1' });
    await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  const stubborn = scriptedProvider('stubborn', async (ctx) => {
    ctx.emit({ kind: 'init', providerSessionId: 'st-1' });
    await new Promise(() => {});
  });

  it('waits no longer than the grace, and a stop never confirmed is recorded as such at the next start', async () => {
    const data = tempDir('shut');
    const app = makeApp({ ACC_SHUTDOWN_GRACE_MS: '300', ACC_CANCEL_GRACE_MS: '60000' }, [obedient, stubborn], data);
    const project = app.registry.get(await register(app, repo()))!;
    const good = app.sessions.create(project, 'obedient', 'wait').id;
    const bad = app.sessions.create(project, 'stubborn', 'wait').id;
    await waitFor(async () => get(app, good).status === 'running' && get(app, bad).status === 'running');
    const began = Date.now();
    await app.sessions.shutdown();
    expect(Date.now() - began).toBeLessThan(2_000);
    expect(get(app, good)).toMatchObject({ status: 'cancelled' });
    expect(get(app, good).events.at(-1)).toMatchObject({ stop: 'confirmed' });
    expect(get(app, bad).status).toBe('cancelling');

    const restarted = makeApp({}, [obedient, stubborn], data);
    const after = restarted.sessions.get(bad)!;
    expect(after.status).toBe('cancelled');
    expect(after.events.at(-1)).toMatchObject({ kind: 'status', status: 'cancelled', stop: 'unconfirmed' });
    expect(restarted.sessions.list().find((s) => s.id === bad)?.stop).toBe('unconfirmed');
  });
});

describe('provenance by turn', () => {
  it('ties a file to a session only while one of its turns ran, not in the idle time between them', async () => {
    let gate: (() => void) | null = null;
    const turns = scriptedProvider('turns', async (ctx) => {
      ctx.emit({ kind: 'init', providerSessionId: 'tu-1' });
      await new Promise<void>((resolve) => { gate = resolve; });
      done(ctx);
    });
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_PROVENANCE_TOLERANCE_MS: '50' }, [turns]);
    const folder = repo();
    const projectId = await register(app, folder);
    const id = app.sessions.create(app.registry.get(projectId)!, 'turns', 'one').id;
    await waitFor(async () => gate !== null);
    const during1 = path.join(folder, 'during-one.md');
    fs.writeFileSync(during1, 'x');
    await new Promise((r) => setTimeout(r, 100));
    gate!();
    await settled(app, id);
    gate = null;
    await new Promise((r) => setTimeout(r, 300));
    const idle = path.join(folder, 'idle.md');
    fs.writeFileSync(idle, 'x');
    await new Promise((r) => setTimeout(r, 300));
    app.sessions.continue(id, 'two');
    await waitFor(async () => gate !== null);
    gate!();
    await settled(app, id, 2);

    const windows = app.sessions.activity(projectId)[0].turns;
    expect(windows).toHaveLength(2);
    const files = (await app.json<ArtifactsResponse>(`/api/projects/${projectId}/artifacts?fresh=1`)).body.artifacts;
    expect(files.find((f) => f.path === 'during-one.md')?.origin).toMatchObject({ kind: 'during-session', session: { id } });
    expect(files.find((f) => f.path === 'idle.md')?.origin.kind).toBe('recent');
  });
});
