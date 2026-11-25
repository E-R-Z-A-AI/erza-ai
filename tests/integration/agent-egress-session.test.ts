import { execFile } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { Project, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { AgentSandbox } from '../../server/src/features/sandbox/index.ts';
import type { MxcChild, MxcModule, MxcRequest } from '../../server/src/features/sandbox/mxc-process.ts';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import type { TurnPolicy } from '../../server/src/features/sessions/live.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { passEnv } from '../support/pass-env.ts';
import { scriptedProvider } from '../support/providers.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    sdk.options.push(options);
    return { interrupt: async () => {}, async *[Symbol.asyncIterator]() {} };
  },
}));
const broken = vi.hoisted(() => ({ on: false }));
vi.mock('../../server/src/shared/net-guard/policy-proxy.ts', async (original) => {
  const real = await original<typeof import('../../server/src/shared/net-guard/policy-proxy.ts')>();
  return { ...real, startPolicyProxy: async (o: Parameters<typeof real.startPolicyProxy>[0]) => { if (broken.on) throw new Error('no port free'); return real.startPolicyProxy(o); } };
});

const seen: TurnContext[] = [];
const run = (env: Record<string, string>, url: string) => new Promise<string>((resolve) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/_proxy$/i.test(k)));
  execFile(process.execPath, ['-e', `fetch(${JSON.stringify(url)}).then((r) => console.log(r.status), (e) => console.log('failed'))`], { env: { ...clean, ...env }, timeout: 20_000 }, (_e, out) => resolve(out.trim()));
});
// A runtime that starts a real child with the environment ERZA gives it, the way a CLI's tools inherit it.
const fake = scriptedProvider('fake', async (ctx) => {
  seen.push(ctx);
  ctx.emit({ kind: 'init', providerSessionId: 'f-1' });
  if (ctx.env?.HTTPS_PROXY) { await run(ctx.env, 'https://blocked.test/'); await run(ctx.env, 'https://blocked.test/again'); }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' });
});

const policyWith = (egressHosts?: TurnPolicy['egressHosts']) => async (): Promise<TurnPolicy> => ({ deniedTiers: [], dataGuard: { on: false, mode: 'warn' }, ...(egressHosts ? { egressHosts } : {}) });
async function session(app: TestApp, provider = 'fake'): Promise<SessionRecord> {
  const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body;
  const { session: s } = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider, prompt: 'go' } })).body;
  return waitFor(async () => { const r = app.sessions.get(s.id)!; return !app.sessions.isActive(s.id) && r; }, 30_000);
}
const logs = (r: SessionRecord) => r.events.flatMap((e) => (e.kind === 'log' ? [e.text] : []));

describe("a session under a project's network policy", () => {
  it('starts exactly as before when the policy has no list', async () => {
    const app = makeApp({}, [fake]);
    app.sessions.usePolicy(policyWith({ allow: null, deny: [] }));
    const r = await session(app);
    expect(r.status).toBe('completed');
    expect(seen.at(-1)!.env?.HTTPS_PROXY).toBeUndefined();
    expect(seen.at(-1)!.networkEnv).toBeUndefined();
    expect(logs(r).some((t) => t.startsWith('Network:'))).toBe(false);
  });

  it("routes the runtime through ERZA's proxy, says which level applies, and shows and audits a refused host once", async () => {
    const app = makeApp({}, [fake]);
    app.sessions.usePolicy(policyWith({ allow: ['example.com'], deny: [] }));
    const r = await session(app);
    expect(r.status).toBe('completed');
    const ctx = seen.at(-1)!;
    expect(ctx.env?.HTTPS_PROXY).toMatch(/^http:\/\/[0-9a-f]+:[0-9a-f]+@127\.0\.0\.1:\d+$/);
    expect(ctx.networkEnv?.https_proxy).toBe(ctx.env?.HTTPS_PROXY);
    expect(logs(r)).toContain("Network: limited to this project's policy, routed through ERZA's proxy (programs can bypass it outside the sandbox). localhost, 127.0.0.1, ::1 are reached without the proxy.");
    expect(logs(r).filter((t) => t.startsWith("Network: ERZA's proxy refused blocked.test"))).toHaveLength(1);
    const rows = app.services.audit.snapshot({ area: 'sessions' }).rows.filter((row) => row.action === 'network refused');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ detail: 'blocked.test', sessionId: r.id, outcome: 'refused' });
  });

  it('does not start the turn when the proxy cannot start, and says why', async () => {
    const app = makeApp({}, [fake]);
    app.sessions.usePolicy(policyWith({ allow: null, deny: ['evil.test'] }));
    broken.on = true;
    const before = seen.length;
    try {
      const r = await session(app);
      expect(r.status).toBe('failed');
      expect(r.events.find((e) => e.kind === 'error')).toMatchObject({ message: expect.stringMatching(/did not start: this project's policy limits the network, and ERZA's proxy could not start: no port free/) });
      expect(seen.length).toBe(before);
    } finally { broken.on = false; }
  });

  it("gives Claude Code the proxy as flag settings, which outrank the project's own settings env", async () => {
    const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 1000, summaryChars: 200 }, listTimeoutMs: 1000, stopGraceMs: 1000 });
    const networkEnv = { HTTPS_PROXY: 'http://u:p@127.0.0.1:9', https_proxy: 'http://u:p@127.0.0.1:9' };
    const ctx = { root: process.cwd(), prompt: 'go', mode: 'default', resume: null, mcpServers: [], env: networkEnv, networkEnv, signal: new AbortController().signal, emit: () => {}, requestApproval: async () => ({ allow: false, reason: '' }) } as TurnContext;
    await claude.runTurn(ctx).catch(() => {});
    expect(sdk.options.at(-1)).toMatchObject({ settings: { env: networkEnv }, env: expect.objectContaining(networkEnv) });
    await claude.runTurn({ ...ctx, env: {}, networkEnv: undefined } as TurnContext).catch(() => {});
    expect(sdk.options.at(-1)).not.toHaveProperty('settings');
  });

  it('shuts every direct way out of the container for a sandboxed Claude, and says the sandbox enforces it', async () => {
    const spawned: MxcRequest[] = [];
    const mxc: MxcModule = {
      getPlatformSupport: () => ({ isSupported: true, availableMethods: ['processcontainer'] }),
      probe: async () => ({ tier: 'base-container', probes: { baseContainerSupportsDenyPaths: true } }),
      spawn: async (request) => { spawned.push(request); return { id: 7, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: async () => ({ exitCode: 0, timedOut: false }), kill() {}, dispose() {} } satisfies MxcChild; },
    };
    const claude = scriptedProvider('claude', async (ctx) => {
      seen.push(ctx);
      ctx.emit({ kind: 'init', providerSessionId: 'c-1' });
      ctx.sandbox?.claude?.spawn({ signal: ctx.signal, command: 'C:\claude\claude.exe', args: [], cwd: ctx.root, env: ctx.env ?? {} }, { files: [], onStderr: () => {}, onPid: () => {} });
      await new Promise((r) => setTimeout(r, 20));
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
    });
    const dataDir = tempDir('data');
    const env = { ACC_AGENT_SANDBOX: 'preferred', ACC_AGENT_SANDBOX_SCOPE: 'all' };
    const config = loadConfig({ ...isolatedEnv(dataDir), ...env });
    const sandbox = new AgentSandbox(config, { dataDir: config.dataDir, appRoot: 'C:/erza', load: async () => mxc, codex: async () => ({ available: false, backend: null, reason: 'no' }), platform: 'win32' });
    const app = makeApp(env, [claude], dataDir, { sandbox });
    app.sessions.setSandbox(sandbox.prepare);
    app.sessions.usePolicy(policyWith({ allow: ['example.com'], deny: [] }));
    const r = await session(app, 'claude');
    expect(r.status).toBe('completed');
    const request = spawned.at(-1) as MxcRequest & { network: { egress: { default: string } }; environment: Record<string, string> };
    expect(request.network.egress.default).toBe('deny');
    expect(request.environment.HTTPS_PROXY).toBe(seen.at(-1)!.env!.HTTPS_PROXY);
    expect(logs(r)).toContain("Network: limited to this project's policy, enforced by the sandbox: every other connection goes through ERZA's proxy. Still reachable directly: this computer, ERZA included.");
  });
});
