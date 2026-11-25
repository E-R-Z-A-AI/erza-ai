import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PersonaResponse, PersonaTestsResponse, PersonaTestsRunResponse, PersonaTryResponse, SessionRecord } from '../../contracts/api.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { PersonaDirectory, PersonaPlacements, PersonaStore } from '../../server/src/features/personas/index.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { validPersonaV2 } from '../../server/src/features/personas/validate.ts';
import { SessionBudget } from '../../server/src/features/sessions/session-budget.ts';
import { makeApp, isolatedEnv, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const idle = scriptedProvider('idle', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
type Msg = { role: string; content: string };
const v1 = (over: Record<string, unknown> = {}) => ({ name: 'Writer', instructions: 'Write.', instructionsFile: null, profileId: 'idle', denies: [], budgetUsdPerMonth: null, next: null, ...over });
const stores = (data = tempDir('data')) => { const config = loadConfig({ ...isolatedEnv(data), ACC_DATA_DIR: data }); const store = new PersonaStore(new Store(data), config); return { data, config, store, dir: new PersonaDirectory(store, config, new PersonaPlacements(new Store(data))) }; };

describe('instructions file reading (review 1, 2)', () => {
  it('refuses a link into the data folder, a directory, an oversized file and hidden characters', async () => {
    const { data, config, store, dir } = stores();
    const inside = path.join(data, 'inside');
    fs.mkdirSync(inside);
    fs.writeFileSync(path.join(inside, 'notes.md'), 'secret notes');
    const outside = tempDir('outside');
    fs.symlinkSync(inside, path.join(outside, 'link'), 'junction');
    const via = (file: string) => store.create(fieldsFromV1(v1({ instructionsFile: file }))).id;

    await expect(dir.open(via(path.join(outside, 'link', 'notes.md')))).rejects.toMatchObject({ status: 409, message: /data folder/ });
    await expect(dir.open(via(outside))).rejects.toMatchObject({ status: 409 });
    const big = path.join(outside, 'big.md');
    fs.writeFileSync(big, 'x'.repeat(config.personaInstructionChars * 4 + 1));
    await expect(dir.open(via(big))).rejects.toMatchObject({ status: 409 });
    const hidden = path.join(outside, 'hidden.md');
    fs.writeFileSync(hidden, 'fine‮text');
    await expect(dir.open(via(hidden))).rejects.toMatchObject({ status: 409, message: /hidden characters/ });
    const ok = path.join(outside, 'ok.md');
    fs.writeFileSync(ok, 'plain words');
    expect((await dir.open(via(ok))).text).toContain('plain words');
  });
});

describe('drafts read no file of their own (review 3)', () => {
  it('compile-preview, try and test runs ignore a draft path, and use only the saved persona\'s own file', async () => {
    const { app, calls } = fakeApp();
    const file = path.join(tempDir('file'), 'mine.md');
    fs.writeFileSync(file, 'MARKER-FROM-FILE');
    const draft = { ...v2(), instructionsFile: file };
    const preview = (body: unknown) => app.json<{ text: string }>('/api/personas/compile-preview', { method: 'POST', body });
    expect((await preview({ draft })).body.text).not.toContain('MARKER-FROM-FILE');
    await app.json('/api/personas/try', { method: 'POST', body: { draft, message: 'hi' } });
    expect(calls[0][0].content).not.toContain('MARKER-FROM-FILE');
    const id = (await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: draft })).body.persona.id;
    expect((await preview({ draft, personaId: id })).body.text).toContain('MARKER-FROM-FILE');
    const other = path.join(path.dirname(file), 'other.md');
    fs.writeFileSync(other, 'OTHER-MARKER');
    expect((await preview({ draft: { ...draft, instructionsFile: other }, personaId: id })).body.text).not.toContain('OTHER-MARKER');
  });
});

describe('model call caps and cost (review 4, 8, 9)', () => {
  it('refuses tries over the per-minute cap and sends no invented cost', async () => {
    const { app } = fakeApp({ ACC_PERSONA_TRY_CALLS_PER_MINUTE: '2' });
    const try_ = () => app.json<PersonaTryResponse>('/api/personas/try', { method: 'POST', body: { draft: v2(), message: 'hi' } });
    const first = await try_();
    expect(first.status).toBe(200);
    expect(first.body).not.toHaveProperty('costUsd');
    expect((await try_()).status).toBe(200);
    expect((await try_()).status).toBe(429);
  });

  it('records a baseline only for a draft equal to the saved persona, and an empty reply is an error', async () => {
    let answer = 'hello';
    const { app } = fakeApp({}, () => answer);
    const id = (await app.json<PersonaResponse>('/api/personas', { method: 'POST', body: v2() })).body.persona.id;
    await app.json(`/api/personas/${id}/tests`, { method: 'PUT', body: { prompts: [{ title: 't', prompt: 'hi', checks: [{ kind: 'contains', text: 'hello' }] }] } });
    const run = (draft: unknown) => app.json<PersonaTestsRunResponse>('/api/personas/tests/run', { method: 'POST', body: { personaId: id, draft, record: true } });
    await run(v2({ personality: { ...v2().personality, freeText: 'Changed.' } }));
    expect((await app.json<PersonaTestsResponse>(`/api/personas/${id}/tests`)).body.lastRuns).toEqual([]);
    await run(v2());
    expect((await app.json<PersonaTestsResponse>(`/api/personas/${id}/tests`)).body.lastRuns).toHaveLength(1);
    answer = '   ';
    expect((await run(v2())).body.runs[0].outcome).toBe('error');
  });
});

describe('migration and flagged rows (review 5)', () => {
  it('flags a row that fails v2 validation, keeps it in the file, refuses to start it and keeps the others', async () => {
    const data = tempDir('data');
    const long = 'N'.repeat(120);
    const base = { instructionsFile: null, profileId: 'idle', denies: [], budgetUsdPerMonth: null, next: null, createdAt: 't', updatedAt: 't' };
    fs.writeFileSync(path.join(data, 'personas.json'), JSON.stringify({ personas: [{ id: 'bad', name: long, instructions: 'x', ...base }, { id: 'good', name: 'Good', instructions: 'fine', ...base }] }));
    const { store, dir } = stores(data);
    expect(store.recovered).toBeNull();
    expect(store.list().map((p) => p.id)).toEqual(['good']);
    await expect(dir.open('bad')).rejects.toMatchObject({ status: 409, message: /needs attention/ });
    expect((await dir.open('good')).session.id).toBe('good');
    store.create(fieldsFromV1(v1()));
    expect(JSON.parse(fs.readFileSync(path.join(data, 'personas.json'), 'utf8')).personas.map((p: { id: string }) => p.id)).toContain('bad');
    expect(stores(data).store.flaggedReason('bad')).toMatch(/identity\.name/);
  });
});

describe('field limits (review 6, 7)', () => {
  const config = loadConfig({});
  const make = (patch: (o: any) => void) => { const o = structuredClone(fieldsFromV1(v1())) as any; patch(o); return o; };
  it('caps the name and refuses C1 controls in one-line fields and NUL or ESC in free text', () => {
    expect(() => validPersonaV2(make((o) => { o.identity.name = 'n'.repeat(config.personaItemChars + 1); }), config)).toThrow();
    expect(() => validPersonaV2(make((o) => { o.identity.purpose = 'a\u0085b'; }), config)).toThrow();
    expect(() => validPersonaV2(make((o) => { o.personality.traits.other = ['a\u009Fb']; }), config)).toThrow();
    expect(() => validPersonaV2(make((o) => { o.personality.freeText = 'a\u001Bb'; }), config)).toThrow();
    expect(() => validPersonaV2(make((o) => { o.personality.freeText = 'a\u0000b'; }), config)).toThrow();
    expect(() => validPersonaV2(make((o) => { o.personality.freeText = 'line one\nline two\ttabbed'; }), config)).not.toThrow();
  });
});

describe('the snapshot holds the budget and its own denies (review 10, 11)', () => {
  it('copies denies, records the budget, and applies the lower of the snapshot and the live cap', async () => {
    const { store, dir } = stores();
    const made = store.create(fieldsFromV1(v1({ denies: ['write'], budgetUsdPerMonth: 2 })));
    const opened = await dir.open(made.id);
    expect(opened.session.budgetUsdPerMonth).toBe(2);
    expect(opened.session.denies).toEqual(['write']);
    expect(opened.session.denies).not.toBe(store.get(made.id)!.limits.denies);

    const records = [{ id: 'a', projectId: 'p', createdAt: new Date().toISOString(), persona: { id: made.id }, events: [{ kind: 'result', ok: true, costUsd: 3, seq: 1, at: new Date().toISOString(), turn: 1 }] }] as unknown as SessionRecord[];
    const budget = new SessionBudget(loadConfig({ ...isolatedEnv(tempDir('b')) }), () => records, (id) => records.find((r) => r.id === id));
    budget.setPersonaCap(() => 10);
    expect(budget.monthBlock('p', made.id)).toBeNull();
    expect(budget.monthBlock('p', made.id, 2)).not.toBeNull();
    budget.setPersonaCap(() => null);
    expect(budget.monthBlock('p', made.id, 2)).not.toBeNull();
  });
});

function v2(over: Record<string, unknown> = {}) {
  return {
    identity: { name: 'Tutor', symbol: null, purpose: '' },
    personality: { traits: { picks: [], other: [] }, thinking: null, tone: null, language: 'auto', values: { picks: [], other: [] }, pushesBack: { picks: [], other: [] }, freeText: 'Teach slowly.' },
    instructionsFile: null, profileId: 'idle', limits: { denies: [], budgetUsdPerMonth: null, ceiling: null }, next: null, ...over,
  };
}

function fakeApp(env: Record<string, string> = {}, reply: () => string = () => 'A reply.'): { app: TestApp; calls: Msg[][] } {
  const app = makeApp(env, [idle]);
  const calls: Msg[][] = [];
  (app.services.models as unknown as { chat: () => unknown }).chat = () => ({ id: 'fake', complete: async (m: Msg[]) => { calls.push(m); return reply(); } });
  return { app, calls };
}

describe('repairing a flagged row (security review)', () => {
  const flaggedFile = (data: string, rows: Record<string, unknown>[]) => new Store(data).writeJson('personas.json', { schemaVersion: 2, personas: rows });

  it('keeps the persona limit, takes a valid createdAt only, and unlinks a deleted flagged row', () => {
    const data = tempDir('data');
    const config = loadConfig({ ...isolatedEnv(data), ACC_DATA_DIR: data, ACC_PERSONA_LIMIT: '1' });
    const fields = validPersonaV2(fieldsFromV1(v1({ name: 'Kept' })), config);
    const bad = (id: string, createdAt: unknown) => ({ id, revision: 1, createdAt, updatedAt: 't', schemaVersion: 2, name: 'x' });
    flaggedFile(data, [{ id: 'live', revision: 1, createdAt: 't', updatedAt: 't', schemaVersion: 2, ...fields, next: 'bad1' }, bad('bad1', 'not a date'), bad('bad2', '2020-05-05T10:00:00.000Z')]);
    const store = new PersonaStore(new Store(data), config);
    expect(store.flaggedList().map((f) => f.id).sort()).toEqual(['bad1', 'bad2']);
    expect(() => store.update('bad2', fields)).toThrow(/already 1 personas/);
    store.remove('bad1');
    expect(store.get('live')?.next).toBeNull();
    store.remove('live');
    const before = Date.now();
    expect(Date.parse(store.update('bad2', fields).createdAt)).toBe(Date.parse('2020-05-05T10:00:00.000Z'));
    flaggedFile(data, [bad('bad3', 'garbage')]);
    const again = new PersonaStore(new Store(data), config);
    expect(Date.parse(again.update('bad3', fields).createdAt)).toBeGreaterThanOrEqual(before);
  });
});
