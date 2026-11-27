import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Persona, PersonasResponse, Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const seen: { prompt: string; mode: string; answers: string[] }[] = [];
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: `a-${Math.random().toString(36).slice(2)}` });
  const answers: string[] = [];
  for (const tool of ['Read', 'Write']) answers.push((await ctx.requestApproval(tool, tool, ctx.signal)).allow ? 'allow' : 'deny');
  seen.push({ prompt: ctx.prompt, mode: ctx.mode, answers });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.6 });
}, { modes: [{ value: 'default', label: 'Ask', note: 'Scripted.', asks: true }, { value: 'auto', label: 'Auto edits', note: 'Scripted.' }] });
// A runtime whose own settings allow a call: it never asks, and only the floor hook it runs before every call sees it.
const floored: (string | null)[] = [];
const allowing = scriptedProvider('allowing', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: `f-${Math.random().toString(36).slice(2)}` });
  floored.push(ctx.floor?.('Write', 'notes.md', { paths: ['notes.md'] }) ?? null, ctx.floor?.('Read', 'notes.md', { paths: ['notes.md'] }) ?? null);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Ask', note: 'Scripted.', asks: true }] });
const blind = scriptedProvider('blind', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false } });

const ALL_ALLOWED = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' };
const project = async (app: TestApp) => {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: ALL_ALLOWED } })).status).toBe(200);
  return p;
};
const persona = (app: TestApp, body: Record<string, unknown>) => app.json<{ persona: Persona; error?: string }>('/api/personas', { method: 'POST', body: { name: 'Reviewer', instructions: 'Review only; never change files.', ...body } });
const start = (app: TestApp, body: Record<string, unknown>) => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { prompt: 'go', ...body } });
const ended = (app: TestApp, id: string) => waitFor(async () => !app.sessions.isActive(id) && app.sessions.get(id), 20_000);

describe('personas', () => {
  it('refuse a restriction a runtime that does not ask ERZA cannot be kept to, and allow an unrestricted one there', async () => {
    const app = makeApp({}, [asker, blind]);
    const refused = await persona(app, { profileId: 'blind', denies: ['shell'] });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/does not send its tool calls to ERZA/);
    expect((await persona(app, { profileId: 'blind', denies: ['write', 'network'] })).status).toBe(409);
    expect((await persona(app, { profileId: 'blind', denies: [] })).status).toBe(201);
    expect((await persona(app, { profileId: 'nowhere' })).status).toBe(409);
    expect((await persona(app, { profileId: 'asker', denies: ['read'] })).status).toBe(400);
  });

  it('on a runtime that does not ask ERZA, a no-write persona is kept by a throwaway copy, says so, and is refused by any start that makes none', async () => {
    const app = makeApp({}, [asker, blind]);
    const p = await project(app);
    const made = await persona(app, { profileId: 'blind', denies: ['write', 'shell'] });
    expect(made.status).toBe(201);
    const listed = (await app.json<PersonasResponse>('/api/personas')).body.personas;
    expect(listed.find((x) => x.id === made.body.persona.id)?.enforcedBy).toBe('copy');
    const asked = await persona(app, { profileId: 'asker', denies: ['write'] });
    expect((await app.json<PersonasResponse>('/api/personas')).body.personas.find((x) => x.id === asked.body.persona.id)?.enforcedBy).toBe('approvals');
    const chat = await start(app, { projectId: p.id, personaId: made.body.persona.id });
    expect(chat.status).toBe(409);
    expect(JSON.stringify(chat.body)).toMatch(/only in a throwaway copy/);

    const record = app.registry.require(p.id);
    const persona_ = { id: made.body.persona.id, name: 'Reviewer', denies: ['write', 'shell'] as ('write' | 'shell')[] };
    expect(() => app.sessions.create(record, 'blind', 'go', undefined, { persona: persona_, throwaway: true })).toThrow(/only in a throwaway copy/);
    expect(() => app.sessions.create(record, 'blind', 'go', undefined, { persona: persona_, throwaway: true, cwd: record.path })).toThrow(/only in a throwaway copy/);
    const copy = tempDir('throwaway-cwd');
    const session = app.sessions.create(record, 'blind', 'go', undefined, { persona: persona_, throwaway: true, cwd: copy });
    expect(session.root).toBe(copy);
    await ended(app, session.id);
  });

  it('carry their instructions into the session and deny the tiers they may not use, even where the project allows them', async () => {
    const app = makeApp({}, [asker, blind]);
    const p = await project(app);
    const made = (await persona(app, { profileId: 'asker', denies: ['write'] })).body.persona;

    expect((await start(app, { projectId: p.id, personaId: made.id, mode: 'auto' })).status).toBe(409);
    const id = (await start(app, { projectId: p.id, personaId: made.id })).body.session.id;
    const record = await ended(app, id);
    expect(record.persona).toMatchObject({ id: made.id, name: 'Reviewer', denies: ['write'] });
    const run = seen.at(-1)!;
    expect(run.prompt).toMatch(/You work here as "Reviewer"[\s\S]*Review only; never change files\.[\s\S]*go$/);
    expect(run.mode).toBe('default');
    expect(run.answers).toEqual(['allow', 'deny']);

    await start(app, { projectId: p.id, provider: 'asker' }).then((r) => ended(app, r.body.session.id));
    expect(seen.at(-1)!.answers).toEqual(['allow', 'allow']);

    // A later edit or removal of the persona never widens a session that ran as it.
    expect((await app.request(`/api/personas/${made.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await start(app, { projectId: p.id, personaId: made.id })).status).toBe(404);
    expect((await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'again' } })).status).toBe(202);
    await waitFor(async () => app.sessions.get(id)!.turn === 2 && !app.sessions.isActive(id), 20_000);
    expect(seen.at(-1)!.answers).toEqual(['allow', 'deny']);
  });

  it('stop at their own monthly budget, which leaves the project and other sessions free', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    const made = (await persona(app, { profileId: 'asker', budgetUsdPerMonth: 1 })).body.persona;
    const first = (await start(app, { projectId: p.id, personaId: made.id })).body.session.id;
    await ended(app, first);
    await ended(app, (await start(app, { projectId: p.id, personaId: made.id })).body.session.id);

    const refused = await start(app, { projectId: p.id, personaId: made.id });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/persona spent \$1\.20 of its \$1 monthly budget/);
    expect((await app.json(`/api/sessions/${first}/continue`, { method: 'POST', body: { prompt: 'more' } })).status).toBe(409);
    expect((await start(app, { projectId: p.id, provider: 'asker' })).status).toBe(201);

    const listed = (await app.json<PersonasResponse>('/api/personas')).body.personas.find((x) => x.id === made.id)!;
    expect(listed.sessions).toBe(2);
    expect(listed.monthSpendUsd).toBeCloseTo(1.2);
  });

  it('read their instructions file again at every start, and refuse a file that cannot be read', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    const file = path.join(tempDir('persona'), 'reviewer.md');
    fs.writeFileSync(file, 'From the file: first version.');
    expect((await persona(app, { profileId: 'asker', instructionsFile: 'relative.md' })).status).toBe(400);
    expect((await persona(app, { profileId: 'asker', instructionsFile: path.join(path.dirname(file), 'missing.md') })).status).toBe(409);
    const made = (await persona(app, { profileId: 'asker', instructionsFile: file })).body.persona;
    await ended(app, (await start(app, { projectId: p.id, personaId: made.id })).body.session.id);
    expect(seen.at(-1)!.prompt).toContain('Review only; never change files.\n\nFrom the file: first version.');
    fs.writeFileSync(file, 'From the file: edited.');
    await ended(app, (await start(app, { projectId: p.id, personaId: made.id })).body.session.id);
    expect(seen.at(-1)!.prompt).toMatch(/From the file: edited\./);
    fs.rmSync(file);
    expect((await start(app, { projectId: p.id, personaId: made.id })).status).toBe(409);
  });

  it('hand finished work to the next persona, never in a circle', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    const reviewer = (await persona(app, { profileId: 'asker', denies: ['write'] })).body.persona;
    const builder = (await persona(app, { name: 'Builder', instructions: 'Build it.', profileId: 'asker', next: reviewer.id })).body.persona;
    const loop = await app.json(`/api/personas/${reviewer.id}`, { method: 'PUT', body: { name: 'Reviewer', instructions: '', profileId: 'asker', next: builder.id } });
    expect(loop.status).toBe(400);
    expect((await app.json(`/api/personas/${reviewer.id}`, { method: 'PUT', body: { name: 'Reviewer', instructions: '', profileId: 'asker', next: reviewer.id } })).status).toBe(400);

    const built = (await start(app, { projectId: p.id, personaId: builder.id })).body.session.id;
    await ended(app, built);
    const handed = await app.json<SessionResponse>(`/api/sessions/${built}/handoff`, { method: 'POST', body: { personaId: reviewer.id } });
    expect(handed.status).toBe(201);
    const review = await ended(app, handed.body.session.id);
    expect(review.persona).toMatchObject({ id: reviewer.id, name: 'Reviewer', denies: ['write'] });
    expect(seen.at(-1)!.prompt).toMatch(/You work here as "Reviewer"[\s\S]*Take over the work above as Reviewer/);
    expect(seen.at(-1)!.answers).toEqual(['allow', 'deny']);

    expect((await app.request(`/api/personas/${reviewer.id}`, { method: 'DELETE' })).status).toBe(204);
    const left = (await app.json<PersonasResponse>('/api/personas')).body.personas.find((x) => x.id === builder.id)!;
    expect(left.next).toBeNull();
  });

  it('hold their limits on calls the runtime would allow without asking', async () => {
    const app = makeApp({}, [allowing]);
    const p = await project(app);
    const made = (await persona(app, { profileId: 'allowing', denies: ['write'] })).body.persona;
    await ended(app, (await start(app, { projectId: p.id, personaId: made.id })).body.session.id);
    expect(floored.slice(-2)).toEqual(["This session's persona may not use write tools.", null]);
  });
});
