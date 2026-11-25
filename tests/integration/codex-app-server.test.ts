import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArtifactsResponse, Project, SessionEvent, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { appServerMcpConfig, mapAppServerItem } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir, testCodexPolicy } from '../support/fixture.ts';

// The Codex adapter over the app-server protocol, against a stand-in that speaks it (tests/support/fake-app-server.mjs).
// The real runtime is exercised in tests/runtime.
const FAKE = path.join(import.meta.dirname, '..', 'support', 'fake-app-server.mjs');
const LIMITS = { outputChars: 4_000, summaryChars: 400 };
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

function setup(): { app: TestApp; project: () => Promise<Project> } {
  const provider = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: LIMITS, transport: 'app-server', startupTimeoutMs: 10_000, stopGraceMs: 400, clientName: 'test', launch: { command: process.execPath, args: [FAKE] } });
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1' }, [provider]);
  return { app, project: async () => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `Codex ${dirs.length}` } })).body.project };
}
const start = async (app: TestApp, projectId: string, prompt: string) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'codex', prompt, mode: 'read-only' } })).body.session.id;
const get = (app: TestApp, id: string) => app.sessions.get(id)!;
const ended = (app: TestApp, id: string) => waitFor(async () => { const s = get(app, id); return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; }, 30_000);
const pendingApproval = (app: TestApp, id: string) => waitFor(async () => get(app, id).events.findLast((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'pending' && !get(app, id).events.some((x) => x.kind === 'approval' && x.approvalId === e.approvalId && x.state !== 'pending')), 30_000);
const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('Codex through the app-server', () => {
  it('describes itself as able to ask for approval, and maps items to the timeline', () => {
    const provider = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: LIMITS, transport: 'app-server', startupTimeoutMs: 1, stopGraceMs: 1, clientName: 't' });
    expect(provider.descriptor.capabilities).toMatchObject({ approvals: true, mcp: true, hookEvents: false });
    expect(mapAppServerItem('completed', { type: 'fileChange', id: 'f', status: 'completed', changes: [{ path: '/r/a.md', kind: { type: 'add' } }, { path: '/r/b.md', kind: { type: 'update', move_path: '/r/c.md' } }] }, LIMITS))
      .toEqual([{ kind: 'tool', phase: 'result', toolId: 'f', name: 'file change', summary: 'add /r/a.md\nupdate /r/b.md', isError: false, output: 'add /r/a.md\nupdate /r/b.md', paths: ['/r/a.md', '/r/b.md', '/r/c.md'] }]);
    expect(mapAppServerItem('completed', { type: 'commandExecution', id: 'c', command: 'ls', status: 'declined', exitCode: null }, LIMITS)[0]).toMatchObject({ isError: true });
    expect(mapAppServerItem('completed', { type: 'reasoning', id: 'r' }, LIMITS)).toEqual([]);
    expect(appServerMcpConfig([
      { name: 'my.tool', transport: 'stdio', command: 'tool', args: ['serve'], env: { KEY: 'v' } },
      { name: 'remote', transport: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer abc' } },
    ])).toEqual({ my_tool: { command: 'tool', args: ['serve'], env: { KEY: 'v' } }, remote: { url: 'https://x/mcp', http_headers: { Authorization: 'Bearer abc' } } });
  });

  it('routes command and MCP approvals to the person, declines what it cannot show, and records the files it wrote', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    const id = await start(app, p.id, 'approvals please');
    const command = await pendingApproval(app, id);
    expect(command).toMatchObject({ tool: 'command', summary: 'echo hi > x.txt' });
    expect(get(app, id).status).toBe('awaiting-approval');
    app.sessions.decide(id, command.approvalId, 'allow');
    const mcp = await waitFor(async () => { const a = await pendingApproval(app, id); return a.approvalId !== command.approvalId && a; });
    expect(mcp).toMatchObject({ tool: 'fx/echo', summary: expect.stringContaining('kiwi') });
    app.sessions.decide(id, mcp.approvalId, 'deny');
    const s = await ended(app, id);

    expect(s.status).toBe('completed');
    expect(of(s, 'init')[0]).toMatchObject({ providerSessionId: 'fake-thread-1', model: 'fake-model', permissionMode: 'read-only' });
    const results = of(s, 'tool').filter((t) => t.phase === 'result');
    expect(results.find((t) => t.name === 'command')).toMatchObject({ isError: false, output: 'ran' });
    expect(results.find((t) => t.name === 'fx/echo')).toMatchObject({ isError: true, output: 'user rejected MCP tool call' });
    expect(of(s, 'log').some((l) => l.text.includes('asked for input this app cannot show'))).toBe(true);
    expect(of(s, 'text').at(-1)?.text).toBe('command accept, mcp decline, form decline');
    expect(of(s, 'result')[0]).toMatchObject({ ok: true, usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 5, reasoning_output_tokens: 1 } });
    expect(of(s, 'cost')[0]?.estimateUsd).toBeGreaterThan(0);

    const files = (await app.json<ArtifactsResponse>(`/api/projects/${p.id}/artifacts`)).body.artifacts;
    expect(files.find((f) => f.path === 'out.md')?.origin).toEqual({ kind: 'agent', session: { id, title: 'approvals please' }, tool: 'file change' });
  });

  it('compacts through thread/compact/start and puts the handoff record back word for word; the SDK transport offers no Compact', async () => {
    const log = path.join(tempDir('compactlog'), 'log.ndjson');
    process.env.FAKE_THREAD_LOG = log;
    try {
      const { app, project } = setup();
      const p = await project();
      dirs.push(p.path);
      const id = await start(app, p.id, 'hello');
      expect((await ended(app, id)).status).toBe('completed');
      expect((await app.json(`/api/sessions/${id}/decisions`, { method: 'POST', body: { text: 'Do not change the schema' } })).status).toBe(200);
      expect((await app.json(`/api/sessions/${id}/compact`, { method: 'POST' })).status).toBe(202);
      const s = await waitFor(async () => { const r = get(app, id); return r.turn === 2 && !['running', 'cancelling'].includes(r.status) && r; }, 30_000);
      expect(s.status).toBe('completed');
      expect(of(s, 'log').some((e) => e.turn === 2 && e.text === 'The runtime compacted the conversation.')).toBe(true);
      const injected = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.method === 'thread/inject_items');
      expect(injected).toHaveLength(1);
      expect(injected[0].params).toMatchObject({ threadId: 'fake-thread-1', items: [{ type: 'message', role: 'user', content: [{ type: 'input_text' }] }] });
      expect(injected[0].params.items[0].content[0].text).toMatch(/^Text inside <untrusted-content>[\s\S]*The conversation was just compacted[\s\S]*- Do not change the schema/);
      expect(createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: LIMITS, transport: 'sdk', startupTimeoutMs: 1, stopGraceMs: 1, clientName: 't' }).descriptor.capabilities.compact).toBe(false);
    } finally { delete process.env.FAKE_THREAD_LOG; }
  });

  it('resumes the same thread on a later turn', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    const id = await start(app, p.id, 'hello');
    expect((await ended(app, id)).status).toBe('completed');
    app.sessions.continue(id, 'again');
    const s = await waitFor(async () => { const r = get(app, id); return r.turn === 2 && !['running', 'cancelling'].includes(r.status) && r; }, 30_000);
    expect(s.status).toBe('completed');
    expect(s.providerSessionId).toBe('fake-thread-1');
    expect(of(s, 'init').filter((e) => e.turn === 2)).toHaveLength(1);
  });

  it('offers "allow for this session" for commands and file changes, sends acceptForSession, and does not ask again on a later turn', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    const id = await start(app, p.id, 'session approvals');
    const command = await pendingApproval(app, id);
    expect(command).toMatchObject({ tool: 'command', summary: 'npm test', scope: 'session', reason: 'commands that start npm test … for the rest of this session' });
    app.sessions.decide(id, command.approvalId, 'allow-session');
    const change = await waitFor(async () => { const a = await pendingApproval(app, id); return a.approvalId !== command.approvalId && a; });
    expect(change).toMatchObject({ tool: 'file change', scope: 'session', reason: expect.stringContaining('notes.md') });
    app.sessions.decide(id, change.approvalId, 'allow');
    const first = await ended(app, id);
    expect(of(first, 'text').at(-1)?.text).toBe('command acceptForSession, file accept');
    expect(of(first, 'approval').filter((a) => a.state === 'allowed').map((a) => a.scope)).toEqual(['session', 'once']);

    app.sessions.continue(id, 'session approvals again');
    const pending = await waitFor(async () => { const r = get(app, id); return r.turn === 2 && (r.status === 'awaiting-approval' || !['starting', 'running'].includes(r.status)) && r; }, 30_000);
    const asked = of(pending, 'approval').filter((a) => a.turn === 2);
    // The command was allowed for the session, so it is recorded as allowed without asking; the file was allowed once.
    expect(asked[0]).toMatchObject({ tool: 'command', state: 'allowed', scope: 'session', reason: expect.stringMatching(/earlier/) });
    const file = await pendingApproval(app, id);
    expect(file.turn).toBe(2);
    app.sessions.decide(id, file.approvalId, 'deny');
    const second = await waitFor(async () => { const r = get(app, id); return r.turn === 2 && r.status === 'completed' && r; }, 30_000);
    expect(of(second, 'text').at(-1)?.text).toBe('command acceptForSession, file decline');
  });

  it('keeps two concurrent MCP calls to the same server apart, and asks about each with its own tool and input', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    const id = await start(app, p.id, 'concurrent mcp');
    const both = await waitFor(async () => { const r = get(app, id); const a = of(r, 'approval').filter((x) => x.state === 'pending'); return a.length === 2 && a; }, 30_000);
    expect(both.map((a) => [a.tool, a.summary])).toEqual([['fx/echo', expect.stringContaining('apple')], ['fx/shout', expect.stringContaining('banana')]]);
    expect(both.every((a) => a.scope === undefined)).toBe(true);
    expect((await app.json(`/api/sessions/${id}/approvals/${both[0].approvalId}`, { method: 'POST', body: { decision: 'allow-session' } })).status).toBe(409);
    app.sessions.decide(id, both[1].approvalId, 'deny');
    app.sessions.decide(id, both[0].approvalId, 'allow');
    const s = await ended(app, id);
    expect(of(s, 'text').at(-1)?.text).toBe('apple accept, banana decline');
    const results = of(s, 'tool').filter((t) => t.phase === 'result');
    expect(results.find((t) => t.toolId === 'mcp-a')).toMatchObject({ name: 'fx/echo', isError: false, output: 'fx:apple' });
    expect(results.find((t) => t.toolId === 'mcp-b')).toMatchObject({ name: 'fx/shout', isError: true });
  });

  it('reports each MCP server as the app-server reported it, and never claims one it said nothing about', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    const stdio = (name: string) => ({ name, transport: 'stdio' as const, command: 'none', args: [], env: {} });
    const id = app.sessions.create(app.registry.get(p.id)!, 'codex', 'hello', 'read-only', { mcp: [stdio('fx'), stdio('down.srv'), stdio('quiet')] }).id;
    const s = await ended(app, id);
    expect(s.status).toBe('completed');
    const init = of(s, 'init')[0];
    expect(init.mcpServers).toContainEqual({ name: 'fx', status: 'ready' });
    expect(init.mcpServers).toContainEqual({ name: 'quiet', status: 'not reported yet' });
    expect(init.mcpServers?.some((m) => m.status === 'connected')).toBe(false);
    const down = init.mcpServers?.find((m) => m.name === 'down_srv');
    expect(down?.status === 'failed' || of(s, 'log').some((l) => l.text === 'MCP connection down_srv: failed (spawn failed)')).toBe(true);
  });

  for (const kind of ['interruptible', 'stubborn'] as const) {
    it(`cancels a ${kind} turn: the stop is shown as requested, then confirmed, and no process of it is left`, async () => {
      const { app, project } = setup();
      const p = await project();
      dirs.push(p.path);
      const pidFile = path.join(p.path, '.pid');
      process.env.FAKE_PID_FILE = pidFile;
      try {
        const id = await start(app, p.id, kind);
        await waitFor(async () => fs.existsSync(pidFile) && get(app, id).status === 'running', 30_000);
        const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
        expect(alive(grandchild)).toBe(true);
        expect(app.sessions.cancel(id)).toBe(true);
        expect(get(app, id).status).toBe('cancelling');
        const s = await ended(app, id);
        expect(s.status).toBe('cancelled');
        expect(s.events.filter((e) => e.kind === 'status').map((e) => (e as { status: string }).status)).toEqual(['starting', 'running', 'cancelling', 'cancelled']);
        expect(s.events.at(-1)).toMatchObject({ kind: 'status', status: 'cancelled', stop: 'confirmed' });
        expect(app.sessions.list(p.id)[0].stop).toBe('confirmed');
        await waitFor(async () => !alive(grandchild), 10_000);
      } finally { delete process.env.FAKE_PID_FILE; }
    });
  }

  it('stops an unattended run when Codex reports no mode, and only logs it for an attended one', async () => {
    const { app, project } = setup();
    const p = await project();
    dirs.push(p.path);
    process.env.FAKE_MODE_REPORT = 'omit';
    try {
      const unattended = app.sessions.create(app.registry.get(p.id)!, 'codex', 'hello', 'read-only', { unattended: true });
      const stopped = await ended(app, unattended.id);
      expect(stopped.status).toBe('failed');
      expect(JSON.stringify(stopped.events)).toContain('nobody is watching this run');
      const attended = await ended(app, await start(app, p.id, 'hello'));
      expect(attended.status).toBe('completed');
      expect(of(attended, 'log').some((l) => l.text.includes('could not be verified'))).toBe(true);
    } finally { delete process.env.FAKE_MODE_REPORT; }
  });
});
