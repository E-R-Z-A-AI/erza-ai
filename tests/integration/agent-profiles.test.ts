import { describe, expect, it } from 'vitest';
import type { AgentProfileResponse, AgentProfilesResponse, AuditResponse, Project, SessionResponse } from '../../contracts/api.ts';
import type { ProviderAdapter, TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

// Profiles over the HTTP routes, against scripted runtimes: built-ins from the listed models, custom CRUD and
// validation, and a session started from a profile carrying its runtime, model and settings to the adapter.
const seen: TurnContext[] = [];
const run = async (ctx: TurnContext) => { seen.push(ctx); ctx.emit({ kind: 'init', providerSessionId: `p-${seen.length}`, model: 'reported-by-runtime' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); };
const listing = (ids: string[]) => async () => ({ models: ids.map((id) => ({ id, label: id.toUpperCase(), description: `${id} model` })), problem: null });
function runtimes(): ProviderAdapter[] {
  return [
    { ...scriptedProvider('claude', run), listModels: listing(['sonnet', 'opus']) },
    { ...scriptedProvider('codex', run), listModels: async () => ({ models: [], problem: 'The runtime did not list its models (offline); set ACC_CODEX_MODELS to offer some.' }) },
    { ...scriptedProvider('acp', run), profileOnly: true },
  ];
}
const send = <T>(app: TestApp, url: string, body?: unknown, method = 'POST') => app.json<T>(url, { method, body });
const project = async (app: TestApp) => (await send<{ project: Project }>(app, '/api/projects', { name: `Agents ${seen.length}` })).body.project;
const done = (app: TestApp, id: string, turn = 1) => waitFor(async () => { const r = app.sessions.get(id)!; return r.turn === turn && r.status === 'completed' && r; }, 30_000);

describe('agent profiles', () => {
  it('offers one built-in profile per runtime and per listed model, never the profile-only runtime', async () => {
    const app = makeApp({}, runtimes());
    const { profiles } = (await app.json<AgentProfilesResponse>('/api/agents/profiles')).body;
    expect(profiles.map((p) => p.id)).toEqual(['claude', 'claude:sonnet', 'claude:opus', 'codex']);
    expect(profiles.find((p) => p.id === 'claude:opus')).toMatchObject({ runtime: 'claude', model: 'opus', label: 'Scripted claude · OPUS', builtin: true, available: true, local: false, problem: null });
    expect(profiles.find((p) => p.id === 'codex')).toMatchObject({ model: null, available: true, problem: expect.stringContaining('ACC_CODEX_MODELS') });
    expect(profiles[0].modes.map((m) => m.value)).toEqual(['default', 'careful']);
  });

  it('marks a built-in agent whose program is missing unavailable, with the way to fix it, and lists no models for it', async () => {
    let found: string | null = null;
    const needing = (id: string): ProviderAdapter => ({ ...scriptedProvider(id, run), needsProgram: true, executable: () => found, listModels: listing(['sonnet']) });
    const app = makeApp({}, [needing('claude'), scriptedProvider('codex', run)]);
    const missing = (await app.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles;
    expect(missing.map((p) => p.id)).toEqual(['claude', 'codex']);
    expect(missing[0]).toMatchObject({ available: false, problem: 'Scripted claude was not found: locate it in Settings.' });
    expect(missing[1]).toMatchObject({ available: true, problem: null });
    found = process.execPath;
    const there = makeApp({}, [needing('claude')]);
    expect((await there.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.map((p) => [p.id, p.available])).toEqual([['claude', true], ['claude:sonnet', true]]);
  });

  it('adds, edits and removes custom profiles, checks every field, and records each change in Activity', async () => {
    const app = makeApp({ ACC_AGENT_PROBE_TIMEOUT_MS: '500' }, runtimes());
    const bad = async (body: Record<string, unknown>) => (await send<{ error: string }>(app, '/api/agents/profiles', body)).body.error;
    expect(await bad({ label: 'x', runtime: 'nonesuch' })).toMatch(/runtime must be one of/);
    expect(await bad({ label: 'x', runtime: 'gemini' })).toMatch(/runtime of its own/);
    expect(await bad({ label: '', runtime: 'codex' })).toMatch(/label is required/);
    expect(await bad({ label: 'x', runtime: 'acp' })).toMatch(/command is required/);
    expect(await bad({ label: 'x', runtime: 'acp', command: 'agent', envNames: ['KEY=secret'] })).toMatch(/not an environment variable name/);
    expect(await bad({ label: 'x', runtime: 'codex', baseUrl: 'http://127.0.0.1:9/v1' })).toMatch(/needs the model/);
    expect(await bad({ label: 'x', runtime: 'claude', baseUrl: 'https://gateway.example/' })).toMatch(/needs keyEnv/);
    expect(await bad({ label: 'x', runtime: 'codex', model: 'm', baseUrl: 'ftp://host' })).toMatch(/http/);
    expect(await bad({ label: 'x', runtime: 'codex', model: 'rm -rf /' })).toMatch(/model must be a model id/);

    const created = await send<AgentProfileResponse>(app, '/api/agents/profiles', { label: 'Local Qwen', runtime: 'codex', model: 'qwen3:8b', baseUrl: 'http://127.0.0.1:9/v1', description: 'Ollama' });
    expect(created.status).toBe(201);
    const id = created.body.definition!.id;
    // Nothing listens on port 9: the profile is local, and says why it cannot be used.
    expect(created.body.profile).toMatchObject({ runtime: 'codex', model: 'qwen3:8b', local: true, builtin: false, available: false, problem: expect.stringContaining('did not answer') });

    const edited = await send<AgentProfileResponse>(app, `/api/agents/profiles/${id}`, { label: 'Gemini', runtime: 'acp', command: 'surely-not-installed-agent', args: ['--experimental-acp'], envNames: ['ERZA_TEST_UNSET_VAR'] }, 'PUT');
    expect(edited.body.definition).toMatchObject({ runtime: 'acp', command: 'surely-not-installed-agent', args: ['--experimental-acp'], model: null, baseUrl: '' });
    expect(edited.body.profile).toMatchObject({ available: false, problem: expect.stringContaining('was not found') });
    expect((await send(app, '/api/agents/profiles/claude', { label: 'x', runtime: 'claude' }, 'PUT')).status).toBe(409);
    expect((await send(app, '/api/agents/profiles/nope', undefined, 'DELETE')).status).toBe(404);

    // Kept in the data folder: a new bridge over the same folder has it.
    const again = makeApp({}, runtimes(), app.config.dataDir);
    expect((await again.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.some((p) => p.id === id)).toBe(true);

    expect((await send(app, `/api/agents/profiles/${id}`, undefined, 'DELETE')).status).toBe(200);
    expect((await app.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.some((p) => p.id === id)).toBe(false);
    const rows = (await app.json<AuditResponse>('/api/audit?area=agents')).body.rows;
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['profile added', 'profile changed', 'profile removed']));
    // The command name only: its arguments may carry a token.
    expect(rows.find((r) => r.action === 'profile changed')?.detail).toContain('surely-not-installed-agent');
    expect(rows.find((r) => r.action === 'profile changed')?.detail).not.toContain('--experimental-acp');
  });

  it('starts a session from a profile with its runtime, model and settings, and keeps them on Continue', async () => {
    const app = makeApp({}, runtimes());
    const p = await project(app);
    const start = async (body: Record<string, unknown>) => (await send<SessionResponse & { error?: string }>(app, '/api/sessions', { projectId: p.id, prompt: 'go', ...body }));

    const byModel = await start({ profileId: 'claude:opus' });
    expect(byModel.status).toBe(201);
    let r = await done(app, byModel.body.session.id);
    expect(r).toMatchObject({ provider: 'claude', profileId: 'claude:opus', model: 'opus' });
    expect(seen.at(-1)).toMatchObject({ model: 'opus' });
    app.sessions.continue(r.id, 'more');
    r = await done(app, r.id, 2);
    expect(r.model).toBe('opus');
    expect(seen.at(-1)).toMatchObject({ model: 'opus', resume: 'p-1' });

    const overridden = await start({ provider: 'codex', model: 'gpt-x' });
    expect(await done(app, overridden.body.session.id)).toMatchObject({ provider: 'codex', profileId: 'codex', model: 'gpt-x' });
    expect((await start({ provider: 'codex', model: 'bad model' })).status).toBe(400);
    expect((await start({ provider: 'acp' })).body.error).toMatch(/agent profile that names the command/);

    const local = (await send<AgentProfileResponse>(app, '/api/agents/profiles', { label: 'Local', runtime: 'codex', model: 'qwen3:8b', baseUrl: 'http://127.0.0.1:11434/v1' })).body.definition!;
    const acp = (await send<AgentProfileResponse>(app, '/api/agents/profiles', { label: 'ACP', runtime: 'acp', command: process.execPath, args: ['agent.mjs'] })).body.definition!;
    const viaLocal = await start({ profileId: local.id, mode: 'careful' });
    expect(await done(app, viaLocal.body.session.id)).toMatchObject({ provider: 'codex', profileId: local.id, model: 'qwen3:8b', mode: 'careful' });
    expect(seen.at(-1)).toMatchObject({ model: 'qwen3:8b', launch: { baseUrl: 'http://127.0.0.1:11434/v1' } });
    const viaAcp = await start({ provider: acp.id });
    const acpSession = await done(app, viaAcp.body.session.id);
    expect(acpSession).toMatchObject({ provider: 'acp', profileId: acp.id });
    expect(seen.at(-1)?.launch).toEqual({ command: process.execPath, args: ['agent.mjs'], envNames: [] });

    // A removed profile cannot be continued with something else in its place.
    await send(app, `/api/agents/profiles/${acp.id}`, undefined, 'DELETE');
    expect(() => app.sessions.continue(acpSession.id, 'again')).toThrow(/was removed/);
  });

  it('asks a cloud provider nothing, and starts no session on it, before consent', async () => {
    const app = makeApp({}, runtimes());
    let probed = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { probed++; return new Response(JSON.stringify({ data: [{ id: 'm' }] })); }) as typeof fetch;
    try {
      const provider = app.services.apiProviders.registry.add({ label: 'Cloud', protocol: 'openai-compatible', baseUrl: 'https://cloud.example/v1', key: { kind: 'none' }, notes: '' });
      const created = (await send<AgentProfileResponse>(app, '/api/agents/profiles', { label: 'On cloud', runtime: 'codex', model: 'm', providerId: provider.id })).body.profile;
      expect(created).toMatchObject({ available: false, problem: expect.stringContaining('Models screen') });
      expect(probed).toBe(0);
      const p = await project(app);
      const refused = await send<{ error: string }>(app, '/api/sessions', { projectId: p.id, profileId: created.id, prompt: 'hi' });
      expect(refused.status).toBe(409);
      expect(refused.body.error).toMatch(/Consent needed/);
      app.services.apiProviders.registry.grant(provider.id);
      expect((await app.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.find((x) => x.id === created.id)).toMatchObject({ available: true });
      expect(probed).toBe(1);
    } finally { globalThis.fetch = realFetch; }
  });
});
