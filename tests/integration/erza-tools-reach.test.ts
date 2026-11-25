import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    const file = (options.extraArgs as Record<string, string> | undefined)?.['mcp-config'];
    const read = file ? JSON.parse(process.getBuiltinModule('node:fs').readFileSync(file, 'utf8')).mcpServers : undefined;
    sdk.options.push({ ...options, ...(read ? { mcpServers: read, mcpFile: file, inlineMcp: options.mcpServers } : {}) });
    return { interrupt: async () => {}, async *[Symbol.asyncIterator]() {} };
  },
}));

const seen: TurnContext[] = [];
const runner = scriptedProvider('runner', async (ctx) => {
  seen.push(ctx);
  ctx.emit({ kind: 'init', providerSessionId: `r-${seen.length}` });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' });
}, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });

const register = async (app: TestApp, name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo(name) } })).body.project;
const run = async (app: TestApp, projectId: string): Promise<TurnContext> => {
  const r = await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'runner', prompt: 'look around' } });
  expect(r.status).toBe(201);
  await waitFor(async () => !app.sessions.isActive(r.body.session.id), 20_000);
  return seen.at(-1)!;
};
const own = (ctx: TurnContext) => ctx.mcpServers.find((s) => s.name === 'erza-tools');

describe("ERZA's own tools reach the agent", () => {
  it('are given to a session marked to stay loaded, and not when that is turned off', async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1' }, [runner]);
    expect(own(await run(app, (await register(app, 'reach-on')).id))).toMatchObject({ alwaysLoad: true });
    const off = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1', ACC_ERZA_TOOLS_ALWAYS_LOAD: '0' }, [runner]);
    const quiet = own(await run(off, (await register(off, 'reach-off')).id));
    expect(quiet).toBeDefined();
    expect(quiet).not.toHaveProperty('alwaysLoad');
  });

  it('are passed to Claude Code as always loaded, and other servers are not', async () => {
    const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 1000, summaryChars: 200 }, listTimeoutMs: 1000, stopGraceMs: 1000 });
    const mcpServers: TurnContext['mcpServers'] = [
      { name: 'erza-tools', transport: 'stdio', command: 'node', args: ['tools.ts'], env: {}, alwaysLoad: true },
      { name: 'other', transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: {} },
    ];
    await claude.runTurn({ root: process.cwd(), prompt: 'go', mode: 'default', resume: null, mcpServers, signal: new AbortController().signal, emit: () => {}, requestApproval: async () => ({ allow: false, reason: '' }) } as TurnContext);
    const passed = sdk.options.at(-1)!.mcpServers as Record<string, Record<string, unknown>>;
    expect(passed['erza-tools']).toMatchObject({ type: 'stdio', command: 'node', alwaysLoad: true });
    expect(passed.other).toEqual({ type: 'http', url: 'http://127.0.0.1:9/mcp', headers: {} });
    const last = sdk.options.at(-1)!;
    expect(last.inlineMcp).toBeUndefined();
    expect(fs.existsSync(last.mcpFile as string)).toBe(false);
  });

  it("stay off for the first session when the person switched them off before it", async () => {
    const app = makeApp({ ACC_ERZA_TOOLS_DEFAULT: '1' }, [runner]);
    const project = await register(app, 'reach-choice');
    const id = (await app.services.connections.list()).connections.find((c) => c.name === 'erza-tools')!.id;
    expect((await app.json(`/api/projects/${project.id}/mcp/${encodeURIComponent(id)}`, { method: 'PUT', body: { enabled: false } })).status).toBe(200);
    expect(own(await run(app, project.id))).toBeUndefined();
    expect((await app.json(`/api/projects/${project.id}/mcp/${encodeURIComponent(id)}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
    expect(own(await run(app, project.id))).toBeDefined();
  });
});
