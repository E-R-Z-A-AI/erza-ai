import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent, SessionRecord, SessionSummary, SkillMergeDraftResponse, SkillRepairState, SkillsResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { writeSkill } from '../support/library.ts';
import { FakeChat } from '../support/model-fakes.ts';

const SECRET = 'sk-ant-abcdefghijklmnopqrstuvwx';
const BODY = [
  '---', 'name: pdf-forms', 'description: Use when filling a tax PDF form.', '---', '', '# PDF forms', '1. Check the form is not locked.', '2. Fill each field.', '', 'Do not use when the form is a Word file.',
].join('\n');
const reply = (over: Record<string, unknown> = {}) => ({ name: 'pdf-forms', description: 'Use when filling a tax PDF form.', body: BODY, rationale: 'Locked forms failed; it now checks first.', updates: true, ...over });

let seq = 0;
const event = (body: Record<string, unknown>) => ({ seq: seq++, at: '2026-01-01T00:00:00Z', turn: 1, ...body }) as SessionEvent;

function record(id: string, status: SessionRecord['status'], skillPath: string, lastCommandFails = false): SessionRecord {
  const events = [
    event({ kind: 'prompt', text: 'fill the tax pdf form' }),
    event({ kind: 'tool', phase: 'call', toolId: 'r', name: 'Read', summary: skillPath }),
    event({ kind: 'tool', phase: 'call', toolId: 'c', name: 'Bash', summary: `pdftk fill --key ${SECRET}` }),
    event({ kind: 'tool', phase: 'result', toolId: 'c', name: 'Bash', summary: '', isError: lastCommandFails, output: 'TOOL-OUTPUT-MARKER' }),
    event({ kind: 'result', ok: status === 'completed', subtype: 'success', text: `The form was locked (${id}).` }),
  ];
  return { id, provider: 'claude', projectId: 'p', projectName: 'p', root: '/x', title: id, status, createdAt: '', updatedAt: '', providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, events };
}

async function setup(chatReply: unknown = reply()) {
  const root = tempDir('repair-src');
  writeSkill(root, 'pdf-forms', { name: 'pdf-forms', description: 'Use when filling a tax PDF form.' }, '1. Fill each field.\n\nDo not use when the form is a Word file.\n');
  const app = makeApp({ ACC_SKILL_ROOTS: root, ACC_SKILL_CACHE_MS: '600000', ACC_SKILL_REPAIR_SESSIONS: '2' });
  const chat = new FakeChat(chatReply);
  vi.spyOn(app.services.models, 'chat').mockReturnValue(chat);
  const skill = (await app.json<SkillsResponse>('/api/skills?rescan=1')).body.skills.find((s) => s.name === 'pdf-forms')!;
  const held = (records: SessionRecord[]) => {
    vi.spyOn(app.sessions, 'list').mockReturnValue(records.map((r) => ({ id: r.id, skillsOpened: [skill.id] }) as unknown as SessionSummary));
    vi.spyOn(app.sessions, 'get').mockImplementation((id) => records.find((r) => r.id === id));
  };
  return { app, chat, skill, held, path: `skills/pdf-forms/SKILL.md` };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('improving a skill from sessions that went wrong', () => {
  it('counts failed, limited and last-command-failed sessions, not cancelled or clean ones', async () => {
    const t = await setup();
    t.held([record('f1', 'failed', t.path), record('l1', 'limited', t.path), record('b1', 'completed', t.path, true), record('k1', 'cancelled', t.path, true), record('ok', 'completed', t.path)]);
    const { body } = await t.app.json<SkillRepairState>(`/api/skills/${t.skill.id}/repair`);
    expect(body).toMatchObject({ wentWrong: 3, reads: 2 });
  });

  it('drafts an update from the latest failures: their requests, endings, failed commands and replies, with secrets hidden', async () => {
    const t = await setup();
    t.held([record('f1', 'failed', t.path, true), record('f2', 'failed', t.path), record('f3', 'failed', t.path)]);
    const { status, body } = await t.app.json<SkillMergeDraftResponse>(`/api/skills/${t.skill.id}/repair-draft`, { method: 'POST' });
    expect(status).toBe(201);
    expect(body.draft.updates).toMatchObject({ id: t.skill.id, name: 'pdf-forms' });
    const sent = t.chat.calls[0].messages.map((m) => m.content).join('\n');
    expect(sent).toContain('<existing-skill name="pdf-forms">');
    expect(sent).toContain('pdftk fill');
    expect(sent).toContain('The form was locked (f2).');
    expect(sent).not.toContain('(f3)');
    expect(sent).not.toContain(SECRET);
    expect(sent).not.toContain('TOOL-OUTPUT-MARKER');
    expect(t.chat.calls[0].messages[0].content).toBe(t.app.services.config.skillRepairPrompt);
  });

  it('refuses when nothing went wrong, and when the model writes a new skill instead of an update', async () => {
    const clean = await setup();
    clean.held([record('ok', 'completed', clean.path)]);
    expect((await clean.app.json(`/api/skills/${clean.skill.id}/repair-draft`, { method: 'POST' })).status).toBe(409);
    expect(clean.chat.calls).toHaveLength(0);

    const stray = await setup(reply({ updates: false, name: 'other-skill' }));
    stray.held([record('f1', 'failed', stray.path)]);
    expect((await stray.app.json(`/api/skills/${stray.skill.id}/repair-draft`, { method: 'POST' })).status).toBe(502);
  });
});
