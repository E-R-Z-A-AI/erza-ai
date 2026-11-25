import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Project, SandboxStatus, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import type { MxcChild, MxcModule, MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const spawned: MxcRequest[] = [];
const fakeMxc = (supported: boolean): MxcModule => ({
  getPlatformSupport: () => ({ isSupported: supported, reason: 'this build is too old', availableMethods: supported ? ['processcontainer'] : [] }),
  probe: async () => ({ tier: 'base-container', probes: { baseContainerSupportsDenyPaths: true } }),
  spawn: async (request) => {
    spawned.push(request);
    const child: MxcChild = { id: 7, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} };
    return child;
  },
});

// A Claude stand-in that asks for its process the way the SDK does, so the hook ERZA gives it is the real one.
const claude = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'c-1' });
  const launched = ctx.sandbox?.claude?.spawn({ signal: ctx.signal, command: 'C:\\claude\\claude.exe', args: ['--print'], cwd: ctx.root, env: {} }, { files: [], onStderr: () => {}, onPid: () => {} });
  await new Promise((r) => setTimeout(r, 20));
  launched?.kill('SIGTERM');
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

function appWith(mode: string, supported: boolean): TestApp {
  const dataDir = tempDir('data');
  const config = loadConfig({ ...isolatedEnv(dataDir), ACC_AGENT_SANDBOX: mode, ACC_AGENT_SANDBOX_SCOPE: 'all' });
  const sandbox = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => fakeMxc(supported), codex: async () => ({ available: false, backend: null, reason: 'Codex is not set up.' }), platform: 'win32' });
  const app = makeApp({ ACC_AGENT_SANDBOX: mode, ACC_AGENT_SANDBOX_SCOPE: 'all' }, [claude], dataDir, { sandbox });
  app.sessions.setSandbox(sandbox.prepare);
  return app;
}

const begin = async (app: TestApp) => {
  const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body;
  const { session } = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'claude', prompt: 'go' } })).body;
  const done = await waitFor(async () => { const r = app.sessions.get(session.id)!; return !['starting', 'running'].includes(r.status) && r; }, 20_000);
  return { project, record: done as SessionRecord };
};

describe('a session under the agent sandbox', () => {
  it('starts Claude in the container with its project writable and the data folder denied, and marks the session sandboxed', async () => {
    spawned.length = 0;
    const app = appWith('preferred', true);
    const { project, record } = await begin(app);
    expect(record.status).toBe('completed');
    expect(record.sandbox).toMatchObject({ mode: 'preferred', active: true, backend: 'mxc' });
    const request = spawned.at(-1) as MxcRequest & { filesystem: { readwritePaths: string[]; deniedPaths: string[] } };
    expect(request.filesystem.readwritePaths[0]).toBe(project.path);
    expect(request.filesystem.deniedPaths).toContain(app.config.dataDir);
    expect(request.workingDirectory).toBe(project.path);
    expect(record.events.some((e) => e.kind === 'log' && e.text.startsWith('Not sandboxed'))).toBe(false);
  });

  it('runs as before and says so on the session when the machine has no container in preferred mode', async () => {
    spawned.length = 0;
    const { record } = await begin(appWith('preferred', false));
    expect(record.status).toBe('completed');
    expect(record.sandbox).toMatchObject({ active: false, backend: null });
    expect(record.events.find((e) => e.kind === 'log' && e.text.startsWith('Not sandboxed'))).toBeDefined();
    expect(spawned).toHaveLength(0);
  });

  it('does not start the turn in required mode when the machine has no container', async () => {
    const { record } = await begin(appWith('required', false));
    expect(record.status).toBe('failed');
    const error = record.events.find((e) => e.kind === 'error');
    expect(error && error.kind === 'error' && error.message).toMatch(/did not start.*required.*too old/s);
    expect(record.events.some((e) => e.kind === 'init')).toBe(false);
  });

  it('says plainly that an off sandbox is off', async () => {
    const { record } = await begin(appWith('off', true));
    expect(record.sandbox).toMatchObject({ mode: 'off', active: false });
    expect(record.sandbox?.note).toContain('off');
  });

  it('shows the state in Permissions as a looser setting when preferred but unavailable', async () => {
    const app = appWith('preferred', false);
    const { project } = await begin(app);
    const view = (await app.json<{ layers: { layer: string; items: { text: string; key?: string; loose?: boolean }[] }[] }>(`/api/projects/${project.id}/permissions`)).body;
    const item = view.layers.find((l) => l.layer === 'policy')!.items.find((i) => i.key === 'sandbox');
    expect(item?.text).toContain('preferred');
    expect(item?.text).toContain('Claude Code is not sandboxed');
    expect(item?.loose).toBe(true);
    const status = (await app.json<SandboxStatus>('/api/sandbox')).body;
    expect(status.mode).toBe('preferred');
  });

  it('refuses Codex full access at once under required, before any turn', async () => {
    const codex = scriptedProvider('codex', async () => {}, { modes: [{ value: 'danger-full-access', label: 'Full access, no approvals', note: '', dangerous: true, unsandboxed: true }], defaultMode: 'danger-full-access' });
    const app = makeApp({ ACC_AGENT_SANDBOX: 'required' }, [codex]);
    const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Full' } })).body;
    const response = await app.json<{ error: string }>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'codex', prompt: 'go', mode: 'danger-full-access', confirmDangerous: true } });
    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/no sandbox.*required/);
  });
});
