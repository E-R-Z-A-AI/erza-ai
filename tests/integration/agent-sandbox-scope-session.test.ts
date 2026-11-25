import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import type { MxcChild, MxcModule, MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const spawned: MxcRequest[] = [];
const mxc = (supported: boolean): MxcModule => ({
  getPlatformSupport: () => ({ isSupported: supported, reason: 'too old', availableMethods: supported ? ['processcontainer'] : [] }),
  probe: async () => ({ tier: 'base-container' }),
  spawn: async (request) => {
    spawned.push(request);
    const child: MxcChild = { id: 3, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} };
    return child;
  },
});

let escalate = false;
const claude = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'c-1', ...(escalate ? { permissionMode: 'bypassPermissions' } : {}) });
  ctx.sandbox?.claude?.spawn({ signal: ctx.signal, command: 'claude.exe', args: [], cwd: ctx.root, env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
  await new Promise<void>((resolve) => { const t = setTimeout(resolve, escalate ? 5_000 : 20); ctx.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true }); });
  if (!ctx.signal.aborted) ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', asks: true, label: 'Default', note: '' }, { value: 'bypassPermissions', label: 'Bypass', note: '', dangerous: true }] });

function appWith(env: Record<string, string>, supported: boolean): TestApp {
  const dataDir = tempDir('data');
  const config = loadConfig({ ...isolatedEnv(dataDir), ...env });
  const sandbox = new AgentSandbox(config, { dataDir, appRoot: 'C:/erza', load: async () => mxc(supported), codex: async () => ({ available: false, backend: null, reason: 'n/a' }), platform: 'win32', exists: () => false });
  const app = makeApp(env, [claude], dataDir, { sandbox });
  app.sessions.setSandbox(sandbox.prepare);
  return app;
}

const settled = (app: TestApp, id: string, turn = 1) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn >= turn && !['starting', 'running', 'cancelling'].includes(r.status) && r; }, 20_000) as Promise<SessionRecord>;
const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const start = async (app: TestApp, projectId: string, body: Record<string, unknown> = {}) => (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go', ...body } })).body.session.id;

describe('which sessions run in the sandbox by default', () => {
  it('leaves an ordinary session unsandboxed, quiet and with Bash, and sandboxes one in bypass', async () => {
    spawned.length = 0;
    escalate = false;
    const app = appWith({ ACC_AGENT_SANDBOX: 'preferred' }, true);
    const p = await project(app);
    const plain = await settled(app, await start(app, p.id));
    expect(plain.sandbox).toMatchObject({ active: false, quiet: true });
    expect(plain.events.some((e) => e.kind === 'log' && e.text.startsWith('Not sandboxed'))).toBe(false);
    expect(spawned).toHaveLength(0);
    const risky = await settled(app, await start(app, p.id, { mode: 'bypassPermissions', confirmDangerous: true }));
    expect(risky.sandbox).toMatchObject({ active: true, backend: 'mxc' });
    expect(spawned).toHaveLength(1);
  });

  it('sandboxes an ordinary session under scope all', async () => {
    spawned.length = 0;
    const app = appWith({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all' }, true);
    const done = await settled(app, await start(app, (await project(app)).id));
    expect(done.sandbox?.active).toBe(true);
  });

  it('warns on a bypass session when the sandbox is missing, and still needs the confirm', async () => {
    const app = appWith({ ACC_AGENT_SANDBOX: 'preferred' }, false);
    const p = await project(app);
    const refused = await app.json<{ error: string }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'claude', prompt: 'go', mode: 'bypassPermissions' } });
    expect(refused.status).toBe(409);
    const done = await settled(app, await start(app, p.id, { mode: 'bypassPermissions', confirmDangerous: true }));
    expect(done.sandbox).toMatchObject({ active: false });
    expect(done.sandbox?.quiet).toBeUndefined();
    expect(done.events.find((e) => e.kind === 'log' && e.text.startsWith('Not sandboxed'))).toBeDefined();
  });
});

describe('unattended runs', () => {
  const run = async (app: TestApp) => {
    const p = await project(app);
    return settled(app, app.sessions.create(app.registry.known(p.id), 'claude', 'go', 'default', { unattended: true }).id);
  };

  it('do not start without the sandbox unless the owner stored the opt-out', async () => {
    escalate = false;
    const refused = await run(appWith({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '0' }, false));
    expect(refused.status).toBe('failed');
    expect(refused.events.some((e) => e.kind === 'error' && /unattended run.*does not start/.test(e.message))).toBe(true);
    const allowed = await run(appWith({ ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1' }, false));
    expect(allowed.status).toBe('completed');
    expect(allowed.sandbox?.active).toBe(false);
  });

  it('run in the sandbox when it is there', async () => {
    escalate = false;
    expect((await run(appWith({ ACC_AGENT_SANDBOX: 'preferred' }, true))).sandbox?.active).toBe(true);
  });
});

describe('a session that escalates while running unsandboxed', () => {
  it('is stopped, and its next turn starts inside the sandbox when it is there', async () => {
    spawned.length = 0;
    escalate = true;
    const app = appWith({ ACC_AGENT_SANDBOX: 'preferred' }, true);
    const id = await start(app, (await project(app)).id);
    const stopped = await settled(app, id);
    expect(stopped.status).toBe('cancelled');
    expect(stopped.events.some((e) => e.kind === 'status' && /moved this session into bypassPermissions/.test(e.message ?? ''))).toBe(true);
    escalate = false;
    app.sessions.continue(id, 'again');
    const next = await settled(app, id, 2);
    expect(next.sandbox?.active).toBe(true);
    expect(spawned.length).toBeGreaterThan(0);
  });

  it('is refused on its next turn when the sandbox is not available', async () => {
    escalate = true;
    const app = appWith({ ACC_AGENT_SANDBOX: 'preferred' }, false);
    const id = await start(app, (await project(app)).id);
    const stopped = await settled(app, id);
    expect(stopped.status).toBe('cancelled');
    escalate = false;
    app.sessions.continue(id, 'again');
    const next = await settled(app, id, 2);
    expect(next.status).toBe('failed');
    expect(next.events.some((e) => e.kind === 'error' && /moved into a mode that acts without asking/.test(e.message))).toBe(true);
  });
});
