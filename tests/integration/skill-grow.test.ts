import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditResponse, SessionEvent, SessionRecord, SkillGrowState, SkillMergeDraftResponse, SkillMergeSaveResponse, SkillsResponse } from '../../contracts/api.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';
import { FakeChat } from '../support/model-fakes.ts';

const SECRET = 'sk-ant-abcdefghijklmnopqrstuvwx';
const GOOD_BODY = [
  '---', 'name: tax-pdf', 'description: Use when filling a tax PDF form.', '---', '', '# Tax PDF', '1. Open the form.', '2. Fill each field.', '', 'Do not use when the form is a Word file.',
].join('\n');
const goodReply = (over: Record<string, unknown> = {}) => ({ name: 'tax-pdf', description: 'Use when filling a tax PDF form.', body: GOOD_BODY, rationale: 'Fills tax forms.', updates: false, ...over });

let seq = 0;
const event = (turn: number, body: Record<string, unknown>) => ({ seq: seq++, at: '2026-01-01T00:00:00Z', turn, ...body }) as SessionEvent;

function record(projectId: string, over: Partial<SessionRecord> = {}, tools = 0): SessionRecord {
  const events = [
    event(1, { kind: 'prompt', text: `fill the tax pdf form, key ${SECRET}` }),
    ...Array.from({ length: tools }, (_, i) => event(1, { kind: 'tool', phase: 'call', toolId: `t${i}`, name: i % 2 ? 'Read' : 'Bash', summary: 'ran', output: 'TOOL-OUTPUT-MARKER' })),
    event(1, { kind: 'result', ok: true, subtype: 'success', text: 'Filled the form.' }),
  ];
  return { id: 'sess-1', provider: 'claude', projectId, projectName: 'p', root: '/x', title: 't', status: 'completed', createdAt: '', updatedAt: '', providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, events, ...over };
}

async function setup(chatReply: unknown = goodReply(), env: Record<string, string> = {}) {
  const root = tempDir('grow-src');
  writeSkill(root, 'pdf-forms', { name: 'pdf-forms', description: 'Fill tax pdf form fields.' }, 'Open the pdf form and fill each tax field.\n');
  for (const n of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta']) writeSkill(root, n, { name: n, description: `Unrelated ${n} chores.` });
  const app: TestApp = makeApp({ ACC_SKILL_ROOTS: root, ACC_SKILL_CACHE_MS: '600000', ACC_SKILL_GROW_COVERED_SCORE: '0.5', ACC_SKILL_GROW_NEAR_SCORE: '0.5', ...env });
  const chat = new FakeChat(chatReply);
  vi.spyOn(app.services.models, 'chat').mockReturnValue(chat);
  const { project } = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Grow' } })).body;
  const skills = (await app.json<SkillsResponse>('/api/skills?rescan=1')).body.skills;
  const show = (r: SessionRecord) => vi.spyOn(app.sessions, 'get').mockReturnValue(r);
  const now = new Date().toISOString();
  const past = (n: number, over: Partial<SessionRecord> = {}) => vi.spyOn(app.sessions, 'records').mockReturnValue(Array.from({ length: n }, (_, i) => record(project.id, { id: `old-${i}`, updatedAt: now, ...over })));
  past(2);
  const state = async () => (await app.json<SkillGrowState>('/api/sessions/sess-1/skill-grow')).body;
  const draft = () => app.json<SkillMergeDraftResponse & { error?: string }>('/api/sessions/sess-1/skill-draft', { method: 'POST' });
  return { app, root, chat, project, skills, show, past, state, draft };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('drafting a skill from a session', () => {
  it('sends the person\'s words, the final reply and tool names only, with secrets hidden', async () => {
    const t = await setup();
    t.show(record(t.project.id, {}, 5));
    const { status, body } = await t.draft();
    expect(status).toBe(201);
    expect(body.draft).toMatchObject({ name: 'tax-pdf', sessionId: 'sess-1', model: 'fake-chat' });
    const sent = t.chat.calls[0].messages.map((m) => m.content).join('\n');
    expect(sent).not.toContain('TOOL-OUTPUT-MARKER');
    expect(sent).not.toContain(SECRET);
    expect(sent).toContain('Filled the form.');
    expect(sent).toContain('{"name":"Bash","count":3}');
  });

  it('answers with a plain error and stores no draft when the model reply is unusable', async () => {
    for (const bad of ['not json', goodReply({ body: GOOD_BODY.replace('Do not use when the form is a Word file.', '') }), goodReply({ description: 'Fills forms.' })]) {
      const t = await setup(bad);
      t.show(record(t.project.id));
      const { status, body } = await t.draft();
      expect(status).toBe(502);
      expect(body.error).toContain('did not reply with a usable skill');
      expect(t.app.store.listJson('skill-merge-drafts')).toHaveLength(0);
    }
  });

  it('says so without a chat model, and refuses a session that is still running', async () => {
    const t = await setup();
    t.show(record(t.project.id));
    vi.mocked(t.app.services.models.chat).mockReturnValue(null);
    expect(await t.draft()).toMatchObject({ status: 503, body: { error: 'Set up a chat model in Models' } });
    expect((await t.state()).suggest).toBe(false);
    vi.mocked(t.app.services.models.chat).mockReturnValue(t.chat);
    t.show(record(t.project.id, { status: 'running' }));
    expect((await t.draft()).status).toBe(409);
    expect(t.chat.calls).toHaveLength(0);
  });

  it('does not call a cloud chat model until the person has allowed it', async () => {
    const t = await setup();
    t.show(record(t.project.id));
    const real = t.app.services.models.status.bind(t.app.services.models);
    vi.spyOn(t.app.services.models, 'status').mockImplementation((c) => ({ ...real(c), cloud: true, host: 'api.example.com' }));
    const refused = await t.draft();
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('api.example.com');
    expect(t.chat.calls).toHaveLength(0);
    expect(await t.state()).toMatchObject({ suggest: false, reader: { host: 'api.example.com', allowed: false } });
    t.app.services.memory.setCloudProposals(true);
    expect((await t.draft()).status).toBe(201);
    expect(t.chat.calls).toHaveLength(1);
  });

  it('offers an improvement of a skill that is not the person\'s own as a new copy, leaving the original', async () => {
    const t = await setup(goodReply({ name: 'whatever', updates: true }));
    t.show(record(t.project.id));
    const { body } = await t.draft();
    expect(body.draft.updates).toMatchObject({ name: 'pdf-forms', owned: false });
    expect(body.draft.updates?.before).toContain('Open the pdf form');
    expect(body.draft.name).toBe('pdf-forms-mine');
    expect(t.chat.calls[0].messages[1].content).toContain('<existing-skill name="pdf-forms">');
    const original = path.join(t.root, 'pdf-forms', 'SKILL.md');
    const before = fs.readFileSync(original, 'utf8');
    const saved = await t.app.json<SkillMergeSaveResponse>(`/api/skills/merge/${body.draft.id}/save`, { method: 'POST', body: {} });
    expect(saved.status).toBe(201);
    expect(saved.body.skill.path).toBe(path.join(fs.realpathSync.native(t.app.config.mergedSkillsDir), 'pdf-forms-mine', 'SKILL.md'));
    expect(fs.readFileSync(original, 'utf8')).toBe(before);
    const rows = (await t.app.json<AuditResponse>('/api/audit')).body.rows.filter((r) => r.area === 'skills').map((r) => r.outcome);
    expect(rows).toEqual(expect.arrayContaining(['drafted', 'saved']));
  });
});

describe('suggesting a skill after a finished session', () => {
  const long = { turn: 3 };
  const quiet = { ACC_SKILL_GROW_COVERED_SCORE: '999' };

  it('suggests only past the turn or tool-call threshold', async () => {
    const t = await setup(goodReply(), quiet);
    t.show(record(t.project.id));
    expect((await t.state()).suggest).toBe(false);
    t.show(record(t.project.id, long));
    expect((await t.state()).suggest).toBe(true);
    t.show(record(t.project.id, {}, 8));
    expect((await t.state()).suggest).toBe(true);
  });

  it('stays quiet for one-off work, and says why when the same kind of job keeps coming back', async () => {
    const t = await setup(goodReply(), quiet);
    t.show(record(t.project.id, long));
    t.past(0);
    expect((await t.state()).suggest).toBe(false);
    t.past(1);
    expect((await t.state()).suggest).toBe(false);
    t.past(2, { updatedAt: '2020-01-01T00:00:00Z' });
    expect((await t.state()).suggest).toBe(false);
    t.past(2, { unattended: true });
    expect((await t.state()).suggest).toBe(false);
    t.past(2, { status: 'failed' });
    expect((await t.state()).suggest).toBe(false);
    const unrelated = record(t.project.id, { updatedAt: new Date().toISOString() });
    t.past(2).mockReturnValue([2, 3].map((i) => ({ ...unrelated, id: `o${i}`, events: [event(1, { kind: 'prompt', text: 'translate the quarterly newsletter into French' })] })));
    expect((await t.state()).suggest).toBe(false);
    t.past(3);
    const state = await t.state();
    expect(state.suggest).toBe(true);
    expect(state.why).toContain('4 times in the last 30 days: "fill the tax pdf form');
  });

  it('stays quiet for unattended, scheduled, child, unfinished and dismissed sessions, or when switched off', async () => {
    const t = await setup(goodReply(), quiet);
    for (const over of [{ unattended: true }, { scheduleId: 's1' }, { parentId: 'lead' }, { status: 'failed' as const }]) {
      t.show(record(t.project.id, { ...long, ...over }));
      expect((await t.state()).suggest).toBe(false);
    }
    t.show(record(t.project.id, long));
    expect((await t.state()).suggest).toBe(true);
    expect((await t.app.json('/api/sessions/sess-1/skill-grow/dismiss', { method: 'POST' })).status).toBe(200);
    expect((await t.state()).suggest).toBe(false);
    const off = await setup(goodReply(), { ...quiet, ACC_SKILL_GROW_SUGGEST: '0' });
    off.show(record(off.project.id, long));
    expect((await off.state()).suggest).toBe(false);
  });

  it('holds a dismissed request back in later sessions until it came up in enough of them, then offers it once, marked', async () => {
    const t = await setup(goodReply(), quiet);
    const as = async (id: string) => { t.show(record(t.project.id, { ...long, id })); return t.state(); };
    expect((await as('sess-1')).suggest).toBe(true);
    await t.app.json('/api/sessions/sess-1/skill-grow/dismiss', { method: 'POST' });
    expect((await as('sess-2')).suggest).toBe(false);
    expect((await as('sess-2')).suggest).toBe(false);
    expect(await as('sess-3')).toMatchObject({ suggest: true, again: 2 });
    expect(await as('sess-3')).toMatchObject({ suggest: true, again: 2 });
    expect((await as('sess-4')).suggest).toBe(false);
    expect(fs.readFileSync(path.join(t.app.store.dir, 'skill-grow-rejected.json'), 'utf8')).not.toContain('tax');
  });

  it('stays quiet for a session that began with a slash command', async () => {
    const t = await setup();
    const r = record(t.project.id, long);
    t.show({ ...r, events: r.events.map((e) => (e.kind === 'prompt' ? { ...e, text: '/harness-init medium' } : e)) });
    expect((await t.state()).suggest).toBe(false);
  });

  it('stays quiet when an enabled skill already covers the request', async () => {
    const t = await setup();
    t.show(record(t.project.id, long));
    expect((await t.state()).suggest).toBe(true);
    const pdf = t.skills.find((s) => s.name === 'pdf-forms')!;
    t.app.services.registry.setEnabled(t.project.id, 'enabledSkills', pdf.id, true);
    expect((await t.state()).suggest).toBe(false);
  });
});
