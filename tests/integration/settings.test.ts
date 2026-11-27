import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HealthResponse, SettingChangeResponse, SettingsResponse } from '../../contracts/api.ts';
import { readKeys } from '../../scripts/gen-config-doc.ts';
import { configKeys, loadConfig } from '../../server/src/shared/config.ts';
import { applySaved, ruleFor, SETTINGS_FILE } from '../../server/src/shared/saved-settings.ts';
import table from '../../server/src/shared/config-keys.json' with { type: 'json' };
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { offerAsProfiles, scriptedProvider } from '../support/providers.ts';

const MODES = [{ value: 'default', label: 'Default', note: 'Asks.' }, { value: 'yolo', label: 'No approvals', note: 'Acts without asking.', dangerous: true }];

function app(env: Record<string, string> = {}) {
  const providers = [scriptedProvider('alpha', async () => {}, { modes: MODES })];
  const made = makeApp(env, providers);
  offerAsProfiles(made.services.agents, providers);
  return made;
}

const put = (a: ReturnType<typeof app>, key: string, body: Record<string, unknown>) => a.json<SettingChangeResponse & { error?: string }>(`/api/settings/${key}`, { method: 'PUT', body });
const list = async (a: ReturnType<typeof app>) => (await a.json<SettingsResponse>('/api/settings')).body;

describe('the config schema', () => {
  it('names every key the docs list, with what the parsers know of it', () => {
    const keys = new Map(configKeys(isolatedEnv(tempDir('keys'))).map((k) => [k.name, k]));
    for (const k of readKeys().filter((k) => !k.name.includes('<'))) expect(keys.has(k.name), k.name).toBe(true);
    expect(keys.get('ACC_MAX_RUNNING_SESSIONS')).toMatchObject({ kind: 'int', fallback: '4' });
    expect(keys.get('ACC_MEMORY_PROPOSALS')).toMatchObject({ kind: 'flag', fallback: '1' });
    expect(keys.get('ACC_KNOWLEDGE_STRATEGY')).toMatchObject({ kind: 'choice', options: ['routing', 'graph'] });
    expect(keys.get('ACC_ATTENDED_MAX_MINUTES')).toMatchObject({ kind: 'int', fallback: null });
    expect(keys.get('ACC_GIT')?.kind).toBe('text');
  });

  it('marks only keys that exist, so a renamed key cannot keep a stale rule', () => {
    const known = new Set([...configKeys(isolatedEnv(tempDir('keys'))).map((k) => k.name), ...readKeys().map((k) => k.name)]);
    const marked = Object.entries(table as Record<string, unknown>).filter(([, v]) => typeof v === 'object').map(([k]) => k);
    expect(marked.filter((k) => !known.has(k))).toEqual([]);
    expect(ruleFor('ACC_MODEL_CHAT_URL').locked).toMatch(/Models screen/);
  });

  it('applies saved values over the environment at start, and skips ones no longer valid or settable', () => {
    const dir = tempDir('saved');
    fs.writeFileSync(path.join(dir, SETTINGS_FILE), JSON.stringify({ values: { ACC_MAX_RUNNING_SESSIONS: '9', ACC_SCHEDULE_CONCURRENCY: 'many', ACC_HOST: '0.0.0.0' } }));
    const env: NodeJS.ProcessEnv = { ...isolatedEnv(dir), ACC_MAX_RUNNING_SESSIONS: '3' };
    expect(applySaved(env).sort()).toEqual(['ACC_HOST', 'ACC_SCHEDULE_CONCURRENCY']);
    expect(loadConfig(env)).toMatchObject({ maxRunningSessions: 9, host: '127.0.0.1', scheduleConcurrency: 2 });
  });
});

describe('settings routes', () => {
  it('change a live setting at once, write it down, audit it, and reset to the environment value', async () => {
    const a = app({ ACC_MAX_RUNNING_SESSIONS: '3' });
    const before = (await list(a)).settings.find((s) => s.key === 'ACC_MAX_RUNNING_SESSIONS')!;
    expect(before).toMatchObject({ value: '3', source: 'environment', defaultValue: '4', editable: true, restart: false, plain: { group: 'sessions' } });

    const changed = await put(a, 'ACC_MAX_RUNNING_SESSIONS', { value: '7' });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ applied: 'now', setting: { value: '7', source: 'saved', environmentValue: '3' } });
    expect(a.config.maxRunningSessions).toBe(7);
    expect((await a.json<HealthResponse>('/api/health')).body.limits.maxRunningSessions).toBe(7);
    expect(JSON.parse(fs.readFileSync(path.join(a.config.dataDir, SETTINGS_FILE), 'utf8'))).toEqual({ values: { ACC_MAX_RUNNING_SESSIONS: '7' } });
    expect(a.services.audit.snapshot({ area: 'settings' }).rows[0]).toMatchObject({ detail: 'ACC_MAX_RUNNING_SESSIONS = 7', outcome: 'applied' });

    const reset = await a.json<SettingChangeResponse>('/api/settings/ACC_MAX_RUNNING_SESSIONS', { method: 'DELETE' });
    expect(reset.body.setting).toMatchObject({ value: '3', source: 'environment' });
    expect(a.config.maxRunningSessions).toBe(3);
  });

  it('refuse what the environment parser refuses, and leave the config as it was', async () => {
    const a = app();
    const bad = await put(a, 'ACC_MAX_RUNNING_SESSIONS', { value: '0' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/positive integer/);
    expect((await put(a, 'ACC_KNOWLEDGE_STRATEGY', { value: 'magic' })).status).toBe(400);
    expect(a.config.maxRunningSessions).toBe(4);
    expect(fs.existsSync(path.join(a.config.dataDir, SETTINGS_FILE))).toBe(false);
  });

  it('never change the data folder, the address, phone access, free text or unknown keys', async () => {
    const a = app();
    for (const key of ['ACC_DATA_DIR', 'ACC_PORT', 'ACC_HOST', 'ACC_REMOTE_HOSTS', 'ACC_REMOTE_USERS', 'ACC_GIT', 'ACC_MODEL_CHAT_URL']) {
      expect((await put(a, key, { value: '1' })).status, key).toBe(403);
    }
    expect((await put(a, 'ACC_NOT_A_THING', { value: '1' })).status).toBe(404);
  });

  it('save a key read only at start without touching the running config', async () => {
    const a = app();
    const changed = await put(a, 'ACC_SCHEDULE_TICK_MS', { value: '60000' });
    expect(changed.body).toMatchObject({ applied: 'restart', setting: { value: '60000', restart: true, pending: true } });
    expect(a.config.scheduleTickMs).toBe(30_000);
  });

  it('ask for a confirm before new chats start with permissions bypassed, and report the defaults on health', async () => {
    const a = app();
    const modes = (await list(a)).settings.find((s) => s.key === 'ACC_DEFAULT_MODE')!;
    expect(modes.options).toEqual([{ value: 'default', label: 'Default', note: 'Asks.' }, { value: 'yolo', label: 'No approvals', note: 'Acts without asking.', dangerous: true }]);

    const refused = await put(a, 'ACC_DEFAULT_MODE', { value: 'yolo' });
    expect(refused.status).toBe(409);
    expect(a.config.defaultMode).toBe('');
    expect((await put(a, 'ACC_DEFAULT_MODE', { value: 'nope' })).status).toBe(400);

    expect((await put(a, 'ACC_DEFAULT_MODE', { value: 'yolo', confirmDangerous: true })).status).toBe(200);
    expect((await a.json<HealthResponse>('/api/health')).body.newChat).toEqual({ agent: null, mode: 'yolo', dangerous: true, fallback: null });
    expect((await put(a, 'ACC_DEFAULT_AGENT', { value: 'alpha' })).status).toBe(200);
    expect((await a.json<HealthResponse>('/api/health')).body.newChat).toEqual({ agent: 'alpha', mode: 'yolo', dangerous: true, fallback: null });
  });

  it('ask for a confirm, with the reason, before a risky setting changes or is reset', async () => {
    const a = app();
    const refused = await put(a, 'ACC_GUARD_BREAKER_REFUSALS', { value: '0' });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('0 turns that stop off');
    expect(a.config.guardBreakerRefusals).toBe(5);
    expect((await put(a, 'ACC_GUARD_BREAKER_REFUSALS', { value: '0', confirmDangerous: true })).status).toBe(200);
    expect(a.config.guardBreakerRefusals).toBe(0);
    expect((await a.json('/api/settings/ACC_GUARD_BREAKER_REFUSALS', { method: 'DELETE', body: {} })).status).toBe(409);
    expect((await put(a, 'ACC_SCHEDULE_TICK_MS', { value: '60000' })).status).toBe(200);
  });

  it('say on health when a saved mode is gone, and take Auto as the new-chat agent', async () => {
    const a = app();
    a.config.defaultMode = 'retired';
    expect((await a.json<HealthResponse>('/api/health')).body.newChat).toMatchObject({ mode: null, dangerous: false, fallback: expect.stringContaining('retired') });
    expect((await put(a, 'ACC_DEFAULT_AGENT', { value: 'auto' })).status).toBe(200);
    expect((await a.json<HealthResponse>('/api/health')).body.newChat).toEqual({ agent: 'auto', mode: null, dangerous: false, fallback: null });
  });

  it('give new projects the default approval policy', async () => {
    const a = app();
    expect((await put(a, 'ACC_APPROVAL_DEFAULT_READ', { value: 'allow-logged', confirmDangerous: true })).status).toBe(200);
    const project = a.registry.add(tempDir('project'));
    expect(project.approvalPolicy).toEqual({ read: 'allow-logged' });
  });
});

describe('voice settings', () => {
  const find = async (a: ReturnType<typeof app>, key: string) => (await list(a)).settings.find((s) => s.key === key)!;

  it('let plain options and words be changed, and keep every program and file path in .env', async () => {
    const a = app({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'whisper-server', ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:9' });
    expect(await find(a, 'ACC_VOICE_LANGUAGE')).toMatchObject({ editable: true, plain: { group: 'voice' }, options: [{ value: 'auto' }, { value: 'ar' }, { value: 'en' }] });
    expect(await find(a, 'ACC_VOICE_STOP_PHRASES')).toMatchObject({ editable: true });
    for (const key of ['ACC_VOICE_TTS_BIN', 'ACC_VOICE_TTS_VOICE_AR', 'ACC_VOICE_TTS_VOICE_EN', 'ACC_SERVICE_WHISPER_CMD', 'ACC_SERVICE_WHISPER_HEALTH_URL']) {
      expect(await find(a, key), key).toMatchObject({ editable: false });
    }
    for (const key of ['ACC_VOICE_TTS_BIN', 'ACC_VOICE_TTS_VOICE_AR']) expect((await put(a, key, { value: 'C:\evil.exe' })).status).toBe(403);
  });

  it('apply a change at once and refuse a language that is not offered', async () => {
    const a = app();
    expect((await put(a, 'ACC_VOICE_LANGUAGE', { value: 'ar' })).body).toMatchObject({ applied: 'now', setting: { value: 'ar', source: 'saved' } });
    expect(a.config.voiceLanguage).toBe('ar');
    expect((await put(a, 'ACC_VOICE_LANGUAGE', { value: 'fr' })).status).toBe(400);
    expect((await put(a, 'ACC_VOICE_SILENCE_MS', { value: '2500' })).status).toBe(200);
    expect(a.config.voiceSilenceMs).toBe(2500);
    expect((await put(a, 'ACC_VOICE_SILENCE_LEVEL', { value: 'loud' })).status).toBe(400);
    expect((await put(a, 'ACC_VOICE_STOP_PHRASES', { value: 'Stop, Done' })).status).toBe(200);
    expect(a.config.voiceStopPhrases).toEqual(['stop', 'done']);
    expect((await put(a, 'ACC_VOICE_PROMPT', { value: '' })).status).toBe(200);
    expect(a.config.voicePrompt).toBe('');
  });

  it('report what is installed by file name only', async () => {
    const dir = tempDir('whisper');
    for (const f of ['ggml-a.bin', 'ggml-b.bin', 'readme.txt']) fs.writeFileSync(path.join(dir, f), '');
    const a = app({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'whisper-server', ACC_SERVICE_WHISPER_ARGS: `-m "${path.join(dir, 'ggml-a.bin')}"`, ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:9' });
    const status = (await a.json<{ whisper: { models: string[]; model: string }; replyVoice: string; piper: { bin: boolean } }>('/api/voice/status')).body;
    expect(status).toMatchObject({ whisper: { model: 'ggml-a.bin', models: ['ggml-a.bin', 'ggml-b.bin'] }, replyVoice: 'browser', piper: { bin: false } });
    expect(JSON.stringify(status)).not.toContain(dir);
  });
});

describe('whisper model choice', () => {
  const folder = () => {
    const dir = tempDir('models');
    for (const f of ['ggml-large-v3-q5_0.bin', 'ggml-turbo-q5_0.bin', 'notes.bin', 'ggml-x.txt']) fs.writeFileSync(path.join(dir, f), '');
    return dir;
  };
  const env = (dir: string) => ({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'whisper-server', ACC_SERVICE_WHISPER_ARGS: `-m "${path.join(dir, 'ggml-turbo-q5_0.bin')}" --port 8178`, ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:9' });

  it('offers only the ggml model files beside the current one, by friendly name', async () => {
    const a = app(env(folder()));
    const s = (await list(a)).settings.find((x) => x.key === 'ACC_VOICE_WHISPER_MODEL')!;
    expect(s).toMatchObject({ editable: true, restart: true, options: [{ value: 'ggml-large-v3-q5_0.bin', label: 'large-v3-q5_0: most accurate, slower' }, { value: 'ggml-turbo-q5_0.bin', label: 'turbo-q5_0: fast, default' }] });
  });

  it('saves a listed name for the next start and refuses anything else', async () => {
    const a = app(env(folder()));
    expect((await put(a, 'ACC_VOICE_WHISPER_MODEL', { value: 'ggml-large-v3-q5_0.bin' })).body).toMatchObject({ applied: 'restart', setting: { value: 'ggml-large-v3-q5_0.bin' } });
    for (const bad of ['ggml-missing.bin', 'notes.bin', '..\ggml-turbo-q5_0.bin', '../ggml-turbo-q5_0.bin', 'C:\\x\\ggml-turbo-q5_0.bin']) expect((await put(a, 'ACC_VOICE_WHISPER_MODEL', { value: bad })).status, bad).toBe(400);
  });

  it('is not editable without a model in the service arguments', async () => {
    const a = app({ ACC_SERVICES: 'whisper', ACC_SERVICE_WHISPER_CMD: 'whisper-server', ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:9' });
    expect((await list(a)).settings.find((x) => x.key === 'ACC_VOICE_WHISPER_MODEL')!.options).toEqual([]);
    expect((await put(a, 'ACC_VOICE_WHISPER_MODEL', { value: 'ggml-a.bin' })).status).toBe(400);
  });

  it('swaps the -m path when the service starts, and refuses a name that is gone', () => {
    const dir = folder();
    const load = (chosen?: string) => loadConfig({ ...isolatedEnv(tempDir('cfg')), ...env(dir), ...(chosen ? { ACC_VOICE_WHISPER_MODEL: chosen } : {}) });
    const args = (chosen?: string) => load(chosen).services[0]!.args;
    const refused = (chosen: string) => expect(load(chosen)).toMatchObject({ services: [], skippedServices: [{ name: 'whisper', reason: expect.stringContaining('ACC_VOICE_WHISPER_MODEL') }] });
    expect(args()).toEqual(['-m', path.join(dir, 'ggml-turbo-q5_0.bin'), '--port', '8178']);
    expect(args('ggml-large-v3-q5_0.bin')).toEqual(['-m', path.join(dir, 'ggml-large-v3-q5_0.bin'), '--port', '8178']);
    refused('ggml-gone.bin');
    refused('..\ggml-turbo-q5_0.bin');
  });
});
