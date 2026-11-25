import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { SessionEvent, SessionRecord } from '../../contracts/api.ts';
import { acpMcpServer, createAcpProvider } from '../../server/src/features/sessions/providers/acp.ts';
import { CLAUDE_REROUTE_VARS, claudeEndpointEnv, claudeSessionEnv, createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import { codexConfigArgs, codexProviderConfig } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir, testCodexPolicy } from '../support/fixture.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], models: null as unknown }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    sdk.options.push(options);
    return {
      interrupt: async () => {}, close: () => {},
      supportedModels: async () => { if (sdk.models instanceof Error) throw sdk.models; return sdk.models; },
      async *[Symbol.asyncIterator]() {},
    };
  },
}));

const LIMITS = { outputChars: 4_000, summaryChars: 400 };
const SUPPORT = path.join(import.meta.dirname, '..', 'support');
const FAKE_APP_SERVER = path.join(SUPPORT, 'fake-app-server.mjs');
const FAKE_ACP = path.join(SUPPORT, 'fake-acp-agent.mjs');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); delete process.env.FAKE_THREAD_LOG; delete process.env.FAKE_ACP_LOG; });

const ctx = (over: Partial<TurnContext> = {}): TurnContext => ({
  root: tempDir('rt'), prompt: 'hi', mode: 'default', resume: null, mcpServers: [], signal: new AbortController().signal,
  emit: () => {}, requestApproval: async () => ({ allow: true, reason: '' }), ...over,
});
const claude = (fallbackModels?: string[]) => createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: 'configured-default', fallbackModels, limits: LIMITS, listTimeoutMs: 2_000, stopGraceMs: 500 });
const codex = (transport: 'app-server' | 'sdk' = 'app-server', model: string | null = null) => createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model, fallbackModels: ['from-config'], limits: LIMITS, transport, startupTimeoutMs: 10_000, stopGraceMs: 400, clientName: 'test', launch: { command: process.execPath, args: [FAKE_APP_SERVER] } });
const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);

describe('per-session model, Claude', () => {
  it('passes the session model over the configured default, and the configured one otherwise', async () => {
    await claude().runTurn(ctx({ model: 'opus', env: { HARNESS_SESSION: 's1' } }));
    expect(sdk.options.at(-1)).toMatchObject({ model: 'opus' });
    // The SDK replaces the environment it is given, so the inherited one travels whole with the identity on top.
    expect(sdk.options.at(-1)?.env).toEqual({ ...claudeSessionEnv(undefined, process.env, false), HARNESS_SESSION: 's1' });
    await claude().runTurn(ctx());
    expect(sdk.options.at(-1)).toMatchObject({ model: 'configured-default' });
  });

  it('passes the configured reasoning effort to Claude Code, and none when it is not set', async () => {
    await createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: 'configured-default', limits: LIMITS, listTimeoutMs: 2_000, stopGraceMs: 500, effort: 'high' }).runTurn(ctx());
    expect(sdk.options.at(-1)).toMatchObject({ effort: 'high' });
    await claude().runTurn(ctx());
    expect(sdk.options.at(-1)?.effort).toBeUndefined();
  });

  it('loads only the Claude settings sources the person chose, all of them by default, and keeps study mode its own', async () => {
    const only = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: 'm', limits: LIMITS, listTimeoutMs: 2_000, stopGraceMs: 500, settingSources: ['project', 'local'] });
    await only.runTurn(ctx());
    expect(sdk.options.at(-1)).toMatchObject({ settingSources: ['project', 'local'] });
    await only.runTurn(ctx({ study: true }));
    expect(sdk.options.at(-1)).toMatchObject({ settingSources: ['user'] });
    await claude().runTurn(ctx());
    expect(sdk.options.at(-1)?.settingSources).toBeUndefined();
    expect(loadConfig({ ...isolatedEnv(tempDir('sources')), ACC_CLAUDE_SETTING_SOURCES: 'none' }).claudeSettingSources).toEqual([]);
    expect(() => loadConfig({ ...isolatedEnv(tempDir('sources-bad')), ACC_CLAUDE_SETTING_SOURCES: 'everything' })).toThrow(/ACC_CLAUDE_SETTING_SOURCES/);
  });

  it('keeps the person\'s own Claude settings out of a run nobody watches, by default', async () => {
    const config = loadConfig(isolatedEnv(tempDir('unattended-sources')));
    expect(config.claudeUnattendedSettingSources).toEqual(['project', 'local']);
    const provider = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: 'm', limits: LIMITS, listTimeoutMs: 2_000, stopGraceMs: 500, settingSources: config.claudeSettingSources, unattendedSettingSources: config.claudeUnattendedSettingSources });
    await provider.runTurn(ctx({ unattended: true, projectSettings: true }));
    expect(sdk.options.at(-1)).toMatchObject({ settingSources: ['project', 'local'] });
    await provider.runTurn(ctx({ unattended: true }));
    expect(sdk.options.at(-1)).toMatchObject({ settingSources: [] });
    await provider.runTurn(ctx());
    expect(sdk.options.at(-1)?.settingSources).toBeUndefined();
  });

  it('drops a shell-wide reroute of Claude Code unless the person keeps it, and keeps the profile endpoint', () => {
    const shell = { PATH: '/bin', ANTHROPIC_API_KEY: 'mine', ANTHROPIC_BASE_URL: 'http://127.0.0.1:1337', ANTHROPIC_AUTH_TOKEN: 'jan', ANTHROPIC_DEFAULT_OPUS_MODEL: 'local-gguf' };
    const plain = claudeSessionEnv(undefined, shell, false);
    expect(plain).toMatchObject({ PATH: '/bin', ANTHROPIC_API_KEY: 'mine' });
    for (const name of CLAUDE_REROUTE_VARS) expect(plain[name]).toBeUndefined();
    expect(claudeSessionEnv(undefined, shell, true)).toMatchObject({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:1337' });
    const viaProfile = claudeSessionEnv({ baseUrl: 'https://gateway.example', keyEnv: 'GW_KEY' }, { ...shell, GW_KEY: 'gw' }, false);
    expect(viaProfile).toMatchObject({ ANTHROPIC_BASE_URL: 'https://gateway.example', ANTHROPIC_API_KEY: 'gw' });
    expect(viaProfile.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(viaProfile.ANTHROPIC_DEFAULT_OPUS_MODEL).toBeUndefined();
  });

  it('reaches another Anthropic-compatible endpoint with only the key the profile names', async () => {
    const env = claudeEndpointEnv({ baseUrl: 'https://gateway.example', keyEnv: 'GW_KEY' }, { PATH: '/bin', GW_KEY: 'gw-secret', ANTHROPIC_API_KEY: 'mine', ANTHROPIC_AUTH_TOKEN: 'mine-too' })!;
    expect(env).toMatchObject({ PATH: '/bin', ANTHROPIC_BASE_URL: 'https://gateway.example', ANTHROPIC_API_KEY: 'gw-secret' });
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(claudeEndpointEnv(undefined, {})).toBeUndefined();
    await claude().runTurn(ctx({ launch: { baseUrl: 'https://gateway.example', keyEnv: 'GW_KEY' } }));
    expect(sdk.options.at(-1)?.env).toMatchObject({ ANTHROPIC_BASE_URL: 'https://gateway.example' });
  });

  it('lists models from the SDK, and falls back to ACC_CLAUDE_MODELS when it cannot', async () => {
    sdk.models = [{ value: 'sonnet', displayName: 'Sonnet', description: 'Everyday' }];
    expect(await claude().listModels!()).toEqual({ models: [{ id: 'sonnet', label: 'Sonnet', description: 'Everyday' }], problem: null });
    sdk.models = new Error('not signed in');
    const fallback = await claude(['claude-a']).listModels!();
    expect(fallback.models.map((m) => m.id)).toEqual(['claude-a']);
    expect(fallback.problem).toMatch(/not signed in.*ACC_CLAUDE_MODELS/);
  });
});

describe('per-session model and local provider, Codex', () => {
  it('sets the session model and a profile endpoint as thread config overrides on the app-server', async () => {
    const log = path.join(tempDir('threadlog'), 'log.ndjson');
    process.env.FAKE_THREAD_LOG = log;
    await codex('app-server', 'configured').runTurn(ctx({ mode: 'read-only', model: 'qwen3:8b', launch: { baseUrl: 'http://127.0.0.1:11434/v1' } }));
    await codex('app-server', 'configured').runTurn(ctx({ mode: 'read-only' }));
    const [local, plain] = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).params);
    expect(local).toMatchObject({ model: 'qwen3:8b', config: { model_provider: 'erza_profile', model_providers: { erza_profile: { base_url: 'http://127.0.0.1:11434/v1', wire_api: 'responses' } } } });
    expect(local.config.model_providers.erza_profile.env_key).toBeUndefined();
    expect(plain.model).toBe('configured');
    expect(plain.config).toEqual({ shell_environment_policy: { exclude: ['ACC_*'] } });
    expect(codexProviderConfig({ baseUrl: 'https://llm.example/v1', keyEnv: 'LLM_KEY' })).toMatchObject({ model_providers: { erza_profile: { env_key: 'LLM_KEY' } } });
    expect(codexProviderConfig(undefined)).toEqual({});
    expect(codexConfigArgs(codexProviderConfig({ baseUrl: 'http://127.0.0.1:11434/v1', contextWindow: 32_768 }))).toEqual([
      '-c', 'model_context_window=32768', '-c', 'model_provider="erza_profile"',
      '-c', 'model_providers.erza_profile={name="ERZA agent profile",base_url="http://127.0.0.1:11434/v1",wire_api="responses"}',
    ]);
  });

  it('lists the models the app-server offers across pages, hidden ones left out', async () => {
    expect((await codex().listModels!()).models.map((m) => m.id)).toEqual(['fake-large', 'fake-mini']);
    const broken = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, fallbackModels: ['from-config'], limits: LIMITS, transport: 'app-server', startupTimeoutMs: 2_000, stopGraceMs: 100, clientName: 't', launch: { command: path.join(tempDir('none'), 'missing-codex'), args: [] } });
    const fallback = await broken.listModels!();
    expect(fallback.models.map((m) => m.id)).toEqual(['from-config']);
    expect(fallback.problem).toMatch(/ACC_CODEX_MODELS/);
  });
});

describe('ACP agents', () => {
  const setup = () => {
    const app = makeApp({}, [createAcpProvider({ agentEnv: passEnv, limits: LIMITS, startupTimeoutMs: 10_000, stopGraceMs: 400, clientName: 'test', commands: { max: 100, nameChars: 64 } })]);
    return app;
  };
  const profile = async (app: TestApp) => (await app.json<{ definition: { id: string } }>('/api/agents/profiles', { method: 'POST', body: { label: 'Fake ACP', runtime: 'acp', command: process.execPath, args: [FAKE_ACP] } })).body.definition.id;
  const start = async (app: TestApp, prompt: string) => {
    const p = (await app.json<{ project: { id: string; path: string } }>('/api/projects', { method: 'POST', body: { name: `ACP ${dirs.length}` } })).body.project;
    dirs.push(p.path);
    return (await app.json<{ session: SessionRecord }>('/api/sessions', { method: 'POST', body: { projectId: p.id, profileId: await profile(app), prompt } })).body.session.id;
  };
  const pending = (app: TestApp, id: string) => waitFor(async () => app.sessions.get(id)!.events.findLast((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'pending'), 30_000);
  const ended = (app: TestApp, id: string, turn = 1) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn === turn && ['completed', 'failed', 'cancelled'].includes(r.status) && r; }, 30_000);

  it('maps the MCP servers it passes to the shapes ACP names', () => {
    expect(acpMcpServer({ name: 'fs', transport: 'stdio', command: 'srv', args: ['-v'], env: { K: 'v' } })).toEqual({ name: 'fs', command: 'srv', args: ['-v'], env: [{ name: 'K', value: 'v' }] });
    expect(acpMcpServer({ name: 'r', transport: 'http', url: 'https://x/mcp', headers: { A: 'b' } })).toEqual({ type: 'http', name: 'r', url: 'https://x/mcp', headers: [{ name: 'A', value: 'b' }] });
  });

  it('runs a prompt, maps updates to the timeline, routes a permission request through approvals at the highest tier, and resumes by loading', async () => {
    const app = setup();
    const id = await start(app, 'permission please');
    const ask = await pending(app, id);
    expect(ask).toMatchObject({ tool: 'acp edit', summary: 'Write notes.md', tier: 'external' });
    app.sessions.decide(id, ask.approvalId, 'allow');
    const s = await ended(app, id);
    expect(s.status).toBe('completed');
    expect(of(s, 'init')[0]).toMatchObject({ providerSessionId: 'acp-session-1' });
    expect(of(s, 'tool').find((t) => t.phase === 'call')).toMatchObject({ toolId: 't1', name: 'Write notes.md', paths: [expect.stringContaining('notes.md')] });
    expect(of(s, 'tool').find((t) => t.phase === 'result')).toMatchObject({ toolId: 't1', isError: false, output: 'wrote' });
    expect(of(s, 'text').map((t) => t.text)).toEqual(['Writing the notes.', 'Done: ok', '[x] write notes']);
    expect(of(s, 'result')[0]).toMatchObject({ ok: true, subtype: 'end_turn' });

    app.sessions.continue(id, 'hello again');
    const again = await ended(app, id, 2);
    expect(again.status).toBe('completed');
    // The replay session/load sends is not shown again.
    expect(of(again, 'text').some((t) => t.text.includes('replayed'))).toBe(false);
    expect(of(again, 'text').at(-1)?.text).toMatch(/^Hello from ACP/);
  });

  describe('Compact', () => {
    const asked = (log: string) => (fs.readFileSync(log, 'utf8').match(/.+/g) ?? []).map((l) => JSON.parse(l)).filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt[0].text as string);
    const withCommands = (names: string[] | null) => { if (names) process.env.FAKE_ACP_COMMANDS = JSON.stringify(names); else delete process.env.FAKE_ACP_COMMANDS; };
    afterAll(() => { delete process.env.FAKE_ACP_COMMANDS; });

    it('is offered only when the agent listed a compact command, runs /compact, then tells the record again', async () => {
      const log = path.join(tempDir('acplog'), 'compact.ndjson');
      process.env.FAKE_ACP_LOG = log;
      withCommands(['plan', 'compact']);
      const app = setup();
      const id = await start(app, 'first');
      await ended(app, id);
      expect(app.sessions.get(id)!.agentCommands).toEqual(['plan', 'compact']);
      await app.json(`/api/sessions/${id}/decisions`, { method: 'POST', body: { text: 'Keep the public API', why: 'agreed' } });
      expect((await app.json(`/api/sessions/${id}/compact`, { method: 'POST' })).status).toBe(202);
      await ended(app, id, 2);
      const prompts = asked(log);
      expect(prompts.slice(1, 3)).toEqual(['/compact', expect.stringContaining('Keep the public API')]);
      expect(of(app.sessions.get(id)!, 'text').some((t) => t.text.includes('noted'))).toBe(false);
    });

    it('is refused with a reason when the agent did not list it', async () => {
      withCommands(['plan']);
      const app = setup();
      const id = await start(app, 'first');
      await ended(app, id);
      const refused = await app.json<{ error: string }>(`/api/sessions/${id}/compact`, { method: 'POST' });
      expect(refused.status).toBe(422);
      expect(refused.body.error).toContain('did not list a compact command');
    });

    it('is refused as busy while the session runs', async () => {
      withCommands(['compact']);
      const app = setup();
      const id = await start(app, 'first');
      await ended(app, id);
      app.sessions.continue(id, 'hang');
      await pending(app, id);
      expect((await app.json(`/api/sessions/${id}/compact`, { method: 'POST' })).status).toBe(409);
      app.sessions.cancel(id);
      await ended(app, id, 2);
    });
  });

  it('a denied request picks the reject option; a cancel answers the pending request as cancelled and ends the turn', async () => {
    const app = setup();
    const denied = await start(app, 'permission please');
    app.sessions.decide(denied, (await pending(app, denied)).approvalId, 'deny');
    const d = await ended(app, denied);
    expect(of(d, 'tool').find((t) => t.phase === 'result')).toMatchObject({ isError: true, output: 'refused' });
    expect(of(d, 'text').some((t) => t.text === 'Done: no')).toBe(true);

    const log = path.join(tempDir('acplog'), 'log.ndjson');
    process.env.FAKE_ACP_LOG = log;
    const hung = await start(app, 'hang');
    expect(await pending(app, hung)).toMatchObject({ tool: 'acp execute', tier: 'external' });
    app.sessions.cancel(hung);
    const c = await ended(app, hung);
    expect(c.status).toBe('cancelled');
    expect(of(c, 'status').at(-1)).toMatchObject({ stop: 'confirmed' });
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.some((m) => m.method === 'session/cancel' && m.params.sessionId === 'acp-session-1')).toBe(true);
    expect(lines.find((m) => m.permissionAnswer)?.permissionAnswer).toEqual({ outcome: { outcome: 'cancelled' } });
  });
});
