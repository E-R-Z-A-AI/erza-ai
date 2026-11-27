import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import type { MxcChild, MxcModule } from '../../server/src/features/sandbox/mxc-process.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const mxc: MxcModule = {
  getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }),
  probe: async () => ({ tier: 'base-container' }),
  spawn: async () => ({ id: 3, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} }) satisfies MxcChild,
};

const BYPASS = 'bypassPermissions';
const ran: { mode: string; floor: string | null }[] = [];
const claude = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'c-1' });
  ran.push({ mode: ctx.mode, floor: ctx.floor?.('Bash', 'rm -rf /', { command: 'rm -rf /' }) ?? null });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', asks: true, label: 'Default', note: '' }, { value: BYPASS, label: 'Bypass permissions', note: '', dangerous: true }] });

function appWith(sandboxed: boolean, extra: Record<string, string> = {}): TestApp {
  const dataDir = tempDir('data');
  const env = { ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'risky', ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT: '1', ...extra };
  const config = loadConfig({ ...isolatedEnv(dataDir), ...env });
  const sandbox = new AgentSandbox(config, { dataDir, appRoot: 'C:/erza', load: async () => mxc, codex: async () => ({ available: false, backend: null, reason: 'n/a' }), platform: sandboxed ? 'win32' : 'linux', exists: () => false });
  const app = makeApp(env, [claude], dataDir, { sandbox });
  app.sessions.setSandbox(sandbox.prepare);
  return app;
}

const projectWith = async (app: TestApp, autonomy: string | null): Promise<Project> => {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  if (autonomy) expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { autonomy, confirmDangerous: true } })).status).toBe(200);
  return p;
};
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn >= 1 && !['starting', 'running', 'cancelling'].includes(r.status) && r; }, 20_000) as Promise<SessionRecord>;
const logs = (r: SessionRecord) => r.events.flatMap((e) => (e.kind === 'log' ? [e.text] : []));

describe('Bypass while isolated', () => {
  it('runs an attended turn in bypass mode when isolated, and the floor still refuses a never-allowed command', async () => {
    ran.length = 0;
    const app = appWith(true);
    const p = await projectWith(app, 'bypass');
    const done = await settled(app, ((await (await app.request('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'claude', prompt: 'go' } })).json()) as SessionResponse).session.id);
    expect(done.sandbox?.active).toBe(true);
    expect(ran[0]).toMatchObject({ mode: BYPASS, floor: expect.stringContaining('never runs this') });
    expect(done.bypassed).toBe(true);
    expect(done.mode).toBe('default');
    expect(logs(done).some((t) => t.startsWith('Bypass (isolated)'))).toBe(true);
  });

  it('starts an unattended workflow-style session in bypass mode only while isolated', async () => {
    ran.length = 0;
    const app = appWith(true);
    const p = await projectWith(app, 'bypass');
    const done = await settled(app, app.sessions.create(app.registry.known(p.id), 'claude', 'go', 'default', { unattended: true, origin: 'workflow' }).id);
    expect(ran[0]?.mode).toBe(BYPASS);
    expect(done.bypassed).toBe(true);
    expect(done.dangerous).toBeUndefined();
  });

  it('falls back to Automatic, and says so once, when the session is not isolated', async () => {
    ran.length = 0;
    const app = appWith(false);
    const p = await projectWith(app, 'bypass');
    const record = app.sessions.create(app.registry.known(p.id), 'claude', 'go', 'default');
    const first = await settled(app, record.id);
    expect(ran[0]?.mode).toBe('default');
    expect(first.bypassed).toBeUndefined();
    expect(logs(first).filter((t) => /set to Bypass while isolated/.test(t))).toHaveLength(1);
    app.sessions.continue(record.id, 'again');
    const second = await waitFor(async () => { const r = app.sessions.get(record.id)!; return r.turn >= 2 && !['starting', 'running', 'cancelling'].includes(r.status) && r; }, 20_000) as SessionRecord;
    expect(ran[1]?.mode).toBe('default');
    expect(logs(second).filter((t) => /set to Bypass while isolated/.test(t))).toHaveLength(1);
  });

  it('leaves an isolated unattended step in an Automatic project in its own mode', async () => {
    ran.length = 0;
    const app = appWith(true);
    const p = await projectWith(app, 'auto');
    await settled(app, app.sessions.create(app.registry.known(p.id), 'claude', 'go', 'default', { unattended: true }).id);
    expect(ran[0]?.mode).toBe('default');
  });

  it('is turned on only on this computer, and only with a confirmation', async () => {
    const app = appWith(true);
    const p = await projectWith(app, null);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { autonomy: 'bypass' } })).status).toBe(409);
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', token: app.token, body: { autonomy: 'bypass', confirmDangerous: true } })).status).toBe(403);
  });
});
