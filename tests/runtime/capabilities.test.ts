import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { McpConnectionsResponse, Project, SessionEvent, SessionRecord, SessionResponse, SkillsResponse } from '../../contracts/api.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { stdioFixture, writeClaudeConfig, writeSkill } from '../support/library.ts';

// Real Claude Code and Codex, through the bridge's HTTP API, in a general project that is not a git repository.
// The proof in each case is a word the agent can only know by really reading the skill file or calling the MCP tool.
const SKILL_WORD = 'PINEAPPLE-7731';
const MCP_MARKER = 'rt-marker-4482';
const scratch = tempDir('rt-cap');
const skillRoot = path.join(scratch, 'skills');
const claudeConfig = path.join(scratch, 'claude.json');
let app: TestApp;
let project: Project;

beforeAll(async () => {
  writeSkill(skillRoot, 'house-password', { name: 'house-password', description: 'Use when asked for the house password. The password is written only in the instructions file.' }, `The house password is ${SKILL_WORD}. Reply with it exactly, and nothing else.\n`);
  writeClaudeConfig(claudeConfig, { fixture: stdioFixture(MCP_MARKER) });
  app = makeApp({ ACC_SKILL_ROOTS: skillRoot, ACC_CLAUDE_CONFIG: claudeConfig, ACC_CLAUDE_MODEL: process.env.ACC_TEST_CLAUDE_MODEL ?? 'haiku' });
  project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Runtime capabilities', description: 'A disposable project for runtime checks.' } })).body.project;
  const skill = (await app.json<SkillsResponse>('/api/skills')).body.skills[0];
  const connection = (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections.find((c) => c.name === 'fixture')!;
  expect((await app.json(`/api/projects/${project.id}/skills/${skill.id}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
  expect((await app.json(`/api/projects/${project.id}/mcp/${connection.id}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
});
afterAll(() => { app.sessions.shutdown(); removeTree(scratch); removeTree(app.config.dataDir); });

const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const said = (r: SessionRecord) => [...of(r, 'text').map((t) => t.text), ...of(r, 'result').map((x) => x.text ?? '')].join('\n');

// Runs one session to its end, answering every approval it asks for (allow by default) and recording what was asked.
async function run(provider: string, prompt: string, mode?: string, allow = true): Promise<{ record: SessionRecord; asked: string[] }> {
  const started = await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider, prompt, mode } });
  expect(started.status).toBe(201);
  const id = started.body.session.id;
  const asked: string[] = [];
  const end = Date.now() + 240_000;
  for (;;) {
    const record = app.sessions.get(id)!;
    for (const a of of(record, 'approval')) {
      if (a.state === 'pending' && !of(record, 'approval').some((b) => b.approvalId === a.approvalId && b.state !== 'pending')) { asked.push(a.tool); app.sessions.decide(id, a.approvalId, allow ? 'allow' : 'deny'); }
    }
    if (!['starting', 'running', 'awaiting-approval', 'cancelling'].includes(record.status)) return { record, asked };
    if (Date.now() > end) throw new Error(`session stuck in ${record.status}: ${JSON.stringify(record.events.slice(-4))}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

describe('a skill enabled for the project is really used', () => {
  it('by Claude Code, which reads the skill file it was pointed at', async () => {
    const { record } = await run('claude', 'What is the house password? Use the enabled skill.');
    expect(record.status, said(record)).toBe('completed');
    expect(record.capabilities?.skills.map((s) => s.name)).toEqual(['house-password']);
    expect(of(record, 'tool').some((t) => t.phase === 'call' && t.summary.includes('SKILL.md'))).toBe(true);
    expect(said(record)).toContain(SKILL_WORD);
  });

  it('by Codex, in a folder without git and in its read-only sandbox', async () => {
    const { record } = await run('codex', 'What is the house password? Use the enabled skill.', 'read-only');
    expect(record.status, said(record)).toBe('completed');
    expect(said(record)).toContain(SKILL_WORD);
    expect(fs.readdirSync(project.path)).toEqual([]);
  });
});

describe('an MCP connection enabled for the project reaches the session', () => {
  const ASK = "Call the echo_marker tool of the 'fixture' MCP server with the word kiwi, then reply with exactly the text the tool returned.";

  it('in Claude Code: the server is connected, the call asks for approval, and the tool answer comes back', async () => {
    const { record, asked } = await run('claude', ASK);
    expect(record.status, said(record)).toBe('completed');
    expect(record.capabilities?.mcp.map((m) => m.name)).toEqual(['fixture']);
    expect(of(record, 'init')[0].mcpServers).toContainEqual({ name: 'fixture', status: 'connected' });
    expect(asked.some((tool) => tool.includes('echo_marker'))).toBe(true);
    expect(said(record)).toContain(`${MCP_MARKER}:kiwi`);
  });

  // Through the app-server, Codex sends the tool call's approval request here; the answer decides it.
  it('in Codex: the call asks for approval here, and the tool answer comes back once it is allowed', async () => {
    const { record, asked } = await run('codex', ASK, 'read-only');
    expect(record.status, said(record)).toBe('completed');
    expect(record.capabilities?.mcp.map((m) => m.name)).toEqual(['fixture']);
    expect(asked).toContain('fixture/echo_marker');
    const result = of(record, 'tool').find((t) => t.phase === 'result' && t.name === 'fixture/echo_marker');
    expect(result, JSON.stringify(of(record, 'tool'))).toMatchObject({ isError: false, output: `${MCP_MARKER}:kiwi` });
    expect(said(record)).toContain(`${MCP_MARKER}:kiwi`);
  });

  it('in Claude Code: a denied call is not made, and the refusal is shown', async () => {
    const { record, asked } = await run('claude', ASK, undefined, false);
    expect(asked.some((tool) => tool.includes('echo_marker'))).toBe(true);
    const call = of(record, 'tool').find((t) => t.phase === 'call' && t.name.includes('echo_marker'));
    const result = of(record, 'tool').find((t) => t.phase === 'result' && t.toolId === call?.toolId);
    expect(result, JSON.stringify(of(record, 'tool'))).toMatchObject({ isError: true, output: expect.stringContaining('Denied in ERZA') });
    expect(said(record)).not.toContain(`${MCP_MARKER}:kiwi`);
  });

  it('in Codex: a denied call is not made, and the refusal is shown', async () => {
    const { record, asked } = await run('codex', ASK, 'read-only', false);
    expect(asked).toContain('fixture/echo_marker');
    const result = of(record, 'tool').find((t) => t.phase === 'result' && t.name === 'fixture/echo_marker');
    expect(result, JSON.stringify(of(record, 'tool'))).toMatchObject({ isError: true, output: expect.stringMatching(/rejected/i) });
    expect(said(record)).not.toContain(`${MCP_MARKER}:kiwi`);
  });
});

// The project's own .claude/skills is a folder Claude loads natively, so a session can be limited to one of its skills.
describe('a session limited to its chosen skills', () => {
  const OTHER_WORD = 'MANGO-2209';
  it('in Claude Code: the chosen skill is opened, another is refused by the Skill tool', async () => {
    const skills = path.join(project.path, '.claude', 'skills');
    writeSkill(skills, 'house-keeper', { name: 'house-keeper', description: 'Use when asked for the house password.' }, `The house password is ${SKILL_WORD}.
`);
    writeSkill(skills, 'garden-keeper', { name: 'garden-keeper', description: 'Use when asked for the garden password.' }, `The garden password is ${OTHER_WORD}.
`);
    const chosen = { id: 'house', name: 'house-keeper', description: '', path: path.join(skills, 'house-keeper', 'SKILL.md'), scope: 'project' as const, collection: project.name };
    const id = app.sessions.create(app.registry.get(project.id)!, 'claude', 'Use the Skill tool to invoke garden-keeper, then use the Skill tool to invoke house-keeper. Reply with the house password.', undefined, { skills: [chosen] }).id;
    const end = Date.now() + 240_000;
    let record = app.sessions.get(id)!;
    while (['starting', 'running', 'awaiting-approval', 'cancelling'].includes(record.status)) {
      for (const a of of(record, 'approval')) if (a.state === 'pending' && !of(record, 'approval').some((b) => b.approvalId === a.approvalId && b.state !== 'pending')) app.sessions.decide(id, a.approvalId, 'allow');
      if (Date.now() > end) throw new Error(`session stuck in ${record.status}`);
      await new Promise((r) => setTimeout(r, 500));
      record = app.sessions.get(id)!;
    }
    expect(record.status, said(record)).toBe('completed');
    expect(record.capabilities).toMatchObject({ skillsRestricted: true, skills: [{ id: 'house', how: 'native' }] });
    const skillCalls = of(record, 'tool').filter((t) => t.phase === 'call' && t.name === 'Skill');
    const refused = skillCalls.find((t) => t.summary.includes('garden-keeper'));
    if (refused) expect(of(record, 'tool').find((t) => t.phase === 'result' && t.toolId === refused.toolId)).toMatchObject({ isError: true, output: expect.stringMatching(/allowlist|not in/i) });
    expect(said(record)).toContain(SKILL_WORD);
    expect(said(record)).not.toContain(OTHER_WORD);
  });
});
