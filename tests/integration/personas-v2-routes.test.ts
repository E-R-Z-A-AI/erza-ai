import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonaResponse, PersonasResponse, PersonaPresetsResponse, Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const seen: { prompt: string; answers: string[] }[] = [];
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: `a-${Math.random().toString(36).slice(2)}` });
  const answers = [(await ctx.requestApproval('Write', 'Write', ctx.signal)).allow ? 'allow' : 'deny'];
  seen.push({ prompt: ctx.prompt, answers });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Ask', note: 'Scripted.', asks: true }] });

const ALL = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' };
const project = async (app: TestApp) => {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: ALL } });
  return p;
};
const v2 = (over: Record<string, unknown> = {}) => ({
  identity: { name: 'Reviewer', symbol: null, purpose: 'Reviews.' },
  personality: { traits: { picks: ['careful'], other: [] }, thinking: null, tone: 'plain', language: 'auto', values: { picks: [], other: [] }, pushesBack: { picks: [], other: [] }, freeText: 'SECRET-FREE-TEXT review only.' },
  instructionsFile: null, profileId: 'asker', limits: { denies: ['write'], budgetUsdPerMonth: null, ceiling: null }, next: null, ...over,
});
const start = (app: TestApp, body: Record<string, unknown>) => app.json<SessionResponse & { error?: string }>('/api/sessions', { method: 'POST', body: { prompt: 'go', ...body } });
const ended = (app: TestApp, id: string) => waitFor(async () => !app.sessions.isActive(id) && app.sessions.get(id), 20_000);

describe('personas v2 routes', () => {
  it('accepts a v1-shaped body for one release and answers with the v2 record (AC-2)', async () => {
    const app = makeApp({}, [asker]);
    const r = await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: { name: 'Old', instructions: '## Role\nDoes it.', profileId: 'asker' } });
    expect(r.status).toBe(201);
    expect(r.body.persona).toMatchObject({ schemaVersion: 2, revision: 1, identity: { name: 'Old', purpose: 'Does it.' }, personality: { freeText: '## Role\nDoes it.' }, name: 'Old' });
    const made = await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2() });
    expect(made.status).toBe(201);
    const put = await app.json<PersonaResponse>(`/api/personas/${made.body.persona.id}`, { method: 'PUT', body: v2({ limits: { denies: [], budgetUsdPerMonth: 3, ceiling: null } }) });
    expect(put.body.persona.revision).toBe(2);
    expect((await app.json<PersonasResponse>('/api/personas')).body.personas).toHaveLength(2);
  });

  it('refuses an over-long compiled text at save and at session start, creating no record (AC-5)', async () => {
    const app = makeApp({ ACC_PERSONA_COMPILED_CHARS: '600' }, [asker]);
    const p = await project(app);
    const file = path.join(tempDir('persona'), 'long.md');
    fs.writeFileSync(file, 'short');
    const made = await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2({ instructionsFile: file, limits: { denies: [], budgetUsdPerMonth: null, ceiling: null } }) });
    expect(made.status).toBe(201);
    expect((await app.json('/api/personas', { method: 'POST', body: v2({ personality: { ...v2().personality, freeText: 'x'.repeat(2000) } }) })).status).toBe(409);
    fs.writeFileSync(file, 'y'.repeat(2000));
    const before = app.sessions.list().length;
    const refused = await start(app, { projectId: p.id, personaId: made.body.persona.id });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toMatch(/ACC_PERSONA_COMPILED_CHARS/);
    expect(app.sessions.list().length).toBe(before);
  });

  it('records the compiled sha at start, and an edit or removal changes no running session (AC-7)', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    const made = (await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2() })).body.persona;
    const sid = (await start(app, { projectId: p.id, personaId: made.id })).body.session.id;
    const first = await ended(app, sid);
    expect(first.persona).toMatchObject({ id: made.id, revision: 1, denies: ['write'], ceiling: null });
    expect(first.persona?.compiledSha).toMatch(/^[0-9a-f]{64}$/);
    expect(seen.at(-1)!.prompt.startsWith('You work here as "Reviewer"')).toBe(true);

    await app.json(`/api/personas/${made.id}`, { method: 'PUT', body: v2({ identity: { name: 'Admin', symbol: null, purpose: '' }, limits: { denies: [], budgetUsdPerMonth: null, ceiling: null } }) });
    await app.json(`/api/sessions/${sid}/continue`, { method: 'POST', body: { prompt: 'again' } });
    await waitFor(async () => app.sessions.get(sid)!.turn === 2 && !app.sessions.isActive(sid), 20_000);
    expect(seen.at(-1)!.answers).toEqual(['deny']);
    expect(app.sessions.get(sid)!.persona).toEqual(first.persona);
    await app.request(`/api/personas/${made.id}`, { method: 'DELETE' });
    expect(app.sessions.get(sid)!.persona).toEqual(first.persona);
  });

  it('serves the five presets with the limits of the old templates (AC-8)', async () => {
    const app = makeApp({}, [asker]);
    const { presets } = (await app.json<PersonaPresetsResponse>('/api/persona-presets')).body;
    expect(Object.fromEntries(presets.map((x) => [x.id, x.fields.limits.denies]))).toEqual({ builder: [], reviewer: ['write'], tester: [], 'spec-writer': ['shell', 'network'], researcher: ['write'] });
    for (const preset of presets) expect((await app.json('/api/personas', { method: 'POST', body: { ...preset.fields, profileId: 'asker' } })).status).toBe(201);
  });

  it('fails closed: unknown persona, corrupt file, unreadable instructions file, unknown field (AC-S6)', async () => {
    const dir = tempDir('data');
    fs.writeFileSync(path.join(dir, 'personas.json'), '{ not json');
    const app = makeApp({}, [asker], dir);
    const p = await project(app);
    expect((await app.json<PersonasResponse>('/api/personas')).body.personas).toEqual([]);
    expect((await start(app, { projectId: p.id, personaId: 'gone' })).status).toBe(404);
    expect((await start(app, { projectId: p.id, personaId: 'x'.repeat(10) })).status).toBe(404);
    expect((await app.json('/api/personas', { method: 'POST', body: { ...v2(), admin: true } })).status).toBe(400);
    expect((await app.json('/api/personas', { method: 'POST', body: v2({ instructionsFile: path.join(dir, 'secret.md') }) })).status).toBe(409);
    expect(app.sessions.list()).toEqual([]);
  });

  it('audits creation, change and migration with ids and field names, never the text (AC-S9)', async () => {
    const dir = tempDir('data');
    fs.writeFileSync(path.join(dir, 'personas.json'), JSON.stringify({ personas: [{ id: 'm1', name: 'Legacy', instructions: 'LEGACY-TEXT', instructionsFile: null, profileId: 'asker', denies: [], budgetUsdPerMonth: null, next: null, createdAt: 't', updatedAt: 't' }] }));
    const app = makeApp({}, [asker], dir);
    const made = (await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2() })).body.persona;
    await app.json(`/api/personas/${made.id}`, { method: 'PUT', body: v2({ personality: { ...v2().personality, tone: 'blunt', freeText: 'NEW-SECRET-TEXT' } }) });
    const rows = app.services.audit.kept().filter((r) => r.area === 'agents');
    const by = (a: string) => rows.find((r) => r.action === a);
    expect(by('persona migrated')?.detail).toBe('1 personas');
    expect(by('persona created')).toBeTruthy();
    expect(by('persona changed')?.detail).toContain('personality.freeText');
    expect(by('persona changed')?.detail).toContain('personality.tone');
    expect(JSON.stringify(rows)).not.toMatch(/SECRET-FREE-TEXT|NEW-SECRET-TEXT|LEGACY-TEXT/);
  });
  it('lists a stored persona that no longer validates, rebuilds it in place keeping its id, or removes it', async () => {
    const dir = tempDir('data');
    const broken = (id: string, name: string) => ({ id, schemaVersion: 2, revision: 4, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: 't', ...v2({ identity: { name, symbol: null, purpose: 'x' }, personality: 'not an object' }) });
    fs.writeFileSync(path.join(dir, 'personas.json'), JSON.stringify({ schemaVersion: 2, personas: [broken('b1', 'Broken one'), broken('b2', 'Broken two')] }));
    const app = makeApp({}, [asker], dir);
    const listed = (await app.json<PersonasResponse>('/api/personas')).body;
    expect(listed.personas).toEqual([]);
    expect(listed.flagged.map((f) => f.name).sort()).toEqual(['Broken one', 'Broken two']);
    expect(listed.flagged[0].reason).toBeTruthy();
    const p = await project(app);
    expect((await start(app, { projectId: p.id, personaId: 'b1' })).status).toBe(409);
    const fixed = await app.json<PersonaResponse>('/api/personas/b1', { method: 'PUT', body: v2({ identity: { name: 'Broken one', symbol: null, purpose: 'Fixed.' } }) });
    expect(fixed.status).toBe(200);
    expect(fixed.body.persona).toMatchObject({ id: 'b1', revision: 5, createdAt: '2026-01-01T00:00:00.000Z' });
    expect((await app.request('/api/personas/b2', { method: 'DELETE' })).status).toBe(204);
    const after = (await app.json<PersonasResponse>('/api/personas')).body;
    expect(after.personas.map((x) => x.id)).toEqual(['b1']);
    expect(after.flagged).toEqual([]);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'personas.json'), 'utf8')) as { personas: { id: string }[] };
    expect(saved.personas.map((x) => x.id)).toEqual(['b1']);
  });
});
