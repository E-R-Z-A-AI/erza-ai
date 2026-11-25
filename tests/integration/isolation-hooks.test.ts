import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { IsolationCheck, Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import type { MxcChild, MxcModule, MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const spawned: MxcRequest[] = [];
const mxc: MxcModule = {
  getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }),
  probe: async () => ({ tier: 'base-container' }),
  spawn: async (request) => {
    spawned.push(request);
    const child: MxcChild = { id: 3, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} };
    return child;
  },
};

const claude = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'c-1' });
  ctx.sandbox?.claude?.spawn({ signal: ctx.signal, command: 'claude.exe', args: [], cwd: ctx.root, env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', asks: true, label: 'Default', note: '' }] });

function appWith(hooks: unknown, extra: Record<string, string> = {}): { app: TestApp; claudeDir: string } {
  const dataDir = tempDir('data');
  const claudeDir = tempDir('claude-home');
  fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ model: 'opus', hooks }));
  const env = { ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all', ACC_CLAUDE_USER_DIR: claudeDir, ...extra };
  const config = loadConfig({ ...isolatedEnv(dataDir), ...env });
  const sandbox = new AgentSandbox(config, { dataDir, appRoot: 'C:/erza', load: async () => mxc, codex: async () => ({ available: false, backend: null, reason: 'n/a' }), platform: 'win32', exists: () => false });
  const app = makeApp(env, [claude], dataDir, { sandbox });
  app.sessions.setSandbox(sandbox.prepare);
  return { app, claudeDir };
}

const bashHook = { Stop: [{ hooks: [{ type: 'command', command: 'echo done >> log.txt' }] }] };
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn >= 1 && !['starting', 'running', 'cancelling'].includes(r.status) && r; }, 20_000) as Promise<SessionRecord>;
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const start = (app: TestApp, projectId: string, body: Record<string, unknown> = {}, token?: string) => app.request('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go', ...body }, ...(token ? { token } : {}) });

describe('a session whose hooks cannot run inside isolation', () => {
  it('does not start silently: the check and the refusal name the hook and why', async () => {
    const { app } = appWith(bashHook);
    const p = await project(app);
    const check = (await app.json<IsolationCheck>(`/api/projects/${p.id}/session-isolation?provider=claude`)).body;
    expect(check.isolate).toBe(true);
    expect(check.hooks).toEqual([expect.objectContaining({ event: 'Stop', source: 'user', command: 'echo done >> log.txt', reason: expect.stringMatching(/Windows isolation cannot start Git Bash/) })]);
    const refused = await start(app, p.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'isolation-hooks', error: expect.stringContaining('echo done') });
  });

  it('runs without isolation only when the person chooses it in the page, marked and recorded', async () => {
    spawned.length = 0;
    const { app } = appWith(bashHook);
    const p = await project(app);
    expect((await start(app, p.id, { withoutIsolation: true }, app.token)).status).toBe(403);
    const made = await start(app, p.id, { withoutIsolation: true });
    expect(made.status).toBe(201);
    const id = ((await made.json()) as SessionResponse).session.id;
    const done = await settled(app, id);
    expect(done.withoutIsolation).toBe(true);
    expect(done.sandbox).toMatchObject({ active: false, chosen: true, note: expect.stringContaining('Not isolated (your choice)') });
    expect(spawned).toHaveLength(0);
    const row = app.services.audit.snapshot({ area: 'sessions' }).rows.find((r) => r.action === 'session started without isolation');
    expect(row).toMatchObject({ actor: 'person', sessionId: id, detail: expect.stringContaining('Stop (user): echo done >> log.txt') });
    expect((await app.json<{ sessions: SessionRecord[] }>('/api/sessions')).body.sessions.find((s) => s.id === id)?.withoutIsolation).toBe(true);
  });

  it('keeps isolation for a session with no such hooks, and never lets an unattended run opt out', async () => {
    const { app } = appWith({ Stop: [{ hooks: [{ type: 'command', command: 'pwsh -File x.ps1', shell: 'powershell' }] }] });
    const p = await project(app);
    expect((await app.json<IsolationCheck>(`/api/projects/${p.id}/session-isolation?provider=claude`)).body).toEqual({ isolate: true, hooks: [] });
    expect((await start(app, p.id, { withoutIsolation: true })).status).toBe(409);
    const isolated = await settled(app, ((await (await start(app, p.id)).json()) as SessionResponse).session.id);
    expect(isolated.sandbox?.active).toBe(true);
    expect(() => app.sessions.create(app.registry.known(p.id), 'claude', 'go', 'default', { unattended: true, withoutIsolation: { hooks: ['x'] } })).toThrow(/attended/);
  });

  it('is refused under required isolation', async () => {
    const { app } = appWith(bashHook, { ACC_AGENT_SANDBOX: 'required' });
    const p = await project(app);
    const id = ((await (await start(app, p.id, { withoutIsolation: true })).json()) as SessionResponse).session.id;
    const done = await settled(app, id);
    expect(done.status).toBe('failed');
    expect(done.events.some((e) => e.kind === 'error' && /isolation is required/.test(e.message))).toBe(true);
  });

  it('converts a user-level hook to PowerShell only for the person in the page, and audits it', async () => {
    const launcher = path.join(tempDir('tools'), 'notify.cmd');
    fs.writeFileSync(launcher, '@echo off');
    const { app, claudeDir } = appWith({ Stop: [{ hooks: [{ type: 'command', command: `"${launcher.replace(/\\/g, '/')}" done` }] }] });
    const p = await project(app);
    const [hook] = (await app.json<IsolationCheck>(`/api/projects/${p.id}/session-isolation?provider=claude`)).body.hooks;
    expect(hook!.powershell).toContain('notify.cmd');
    expect((await app.request('/api/sandbox/hooks/convert', { method: 'POST', body: { ref: hook!.ref }, token: app.token })).status).toBe(403);
    expect((await app.request('/api/sandbox/hooks/convert', { method: 'POST', body: { ref: hook!.ref } })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8')).hooks.Stop[0].hooks[0].shell).toBe('powershell');
    expect((await app.json<IsolationCheck>(`/api/projects/${p.id}/session-isolation?provider=claude`)).body.hooks).toEqual([]);
    expect(app.services.audit.snapshot({ area: 'harness' }).rows.some((r) => r.action === 'user-level hook converted to PowerShell')).toBe(true);
  });
});
