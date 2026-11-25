import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelsResponse, SubscriptionRuntime } from '../../contracts/api.ts';
import { modelDown } from '../../server/src/features/assistant/answer.ts';
import { Catalog } from '../../server/src/features/assistant/catalog.ts';
import { decide } from '../../server/src/features/assistant/decide.ts';
import { runCli } from '../../server/src/features/models/adapters/cli.ts';
import { subscription } from '../../server/src/features/models/adapters/subscription.ts';
import type { Gateway } from '../../server/src/features/models/gateway.ts';
import { failureOf } from '../../server/src/features/models/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

interface Seen { args: string[]; cwd: string; files: Record<string, string>; env: string[]; input: string }
const DECISION = { reason: 'a question', route: 'answer', target: 'none', confidence: 0.9 };
const catalog = new Catalog({ projects: [{ id: 'p1', name: 'Backend' }], skills: [], schedules: [] }, 40);
const decideOptions = { threshold: 0.7, timeoutMs: 10_000, maxTokens: 200 };
const saved = { ...process.env };
afterEach(() => { for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

// A stand-in program run by node: it writes what it was given to a log, then does `then`. The environment it gets is ERZA's choice, so the log path is written in.
function fakeCli(then: string): { script: string; seen: () => Seen } {
  const dir = tempDir('fake-cli');
  const log = path.join(dir, 'seen.json');
  const script = path.join(dir, 'fake.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(2); let input = '';
process.stdin.on('data', (c) => { input += c; }).on('end', () => {
  const files = Object.fromEntries(fs.readdirSync(process.cwd()).map((f) => [f, fs.readFileSync(f, 'utf8')]));
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args, cwd: process.cwd(), files, env: Object.keys(process.env), input }));
  const out = args.includes('--output-last-message') ? path.join(process.cwd(), args[args.indexOf('--output-last-message') + 1]) : null;
  ${then}
});`);
  return { script, seen: () => JSON.parse(fs.readFileSync(log, 'utf8')) as Seen };
}

function service(runtime: SubscriptionRuntime, script: string) {
  const config = loadConfig({ ...isolatedEnv(tempDir('sub')), ACC_MODEL_TIMEOUT_MS: '20000' });
  const g = { settings: { ...config.modelServices.chat, adapter: 'subscription', url: `cli://${runtime}`, model: '' }, cli: (job, signal) => runCli({ ...job, command: process.execPath, args: (dir) => [script, ...job.args(dir)] }, config, signal) } as Pick<Gateway, 'settings' | 'cli'>;
  return subscription.build.chat!(g as Gateway);
}
const after = (flag: string, args: string[]) => args[args.indexOf(flag) + 1];

describe('Claude subscription as the Chat model', () => {
  it('runs Claude Code with no tools, no MCP, no settings, in an empty folder of its own, with no key', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-never';
    process.env.CLAUDE_CONFIG_DIR = 'C:/own-sign-in';
    const fake = fakeCli(`process.stdout.write(JSON.stringify({ is_error: false, result: '', structured_output: ${JSON.stringify(DECISION)} }));`);
    const decided = await decide(service('claude', fake.script), 'what is ERZA?', catalog, null, decideOptions);
    expect(decided).toMatchObject({ fallback: null, decision: { route: 'answer', confidence: 0.9 } });
    const seen = fake.seen();
    expect(seen.args[0]).toBe('-p');
    expect(after('--tools', seen.args)).toBe('');
    expect(after('--setting-sources', seen.args)).toBe('');
    expect(after('--permission-mode', seen.args)).toBe('dontAsk');
    expect(seen.args).toEqual(expect.arrayContaining(['--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--json-schema']));
    expect(seen.args.join(' ')).not.toMatch(/--mcp-config|--add-dir|dangerously|bypassPermissions|--allowed/);
    expect(path.dirname(seen.cwd).toLowerCase()).toBe(fs.realpathSync.native(os.tmpdir()).toLowerCase());
    expect(path.basename(seen.cwd)).toMatch(/^erza-chat-/);
    expect(seen.files).toEqual({});
    expect(fs.existsSync(seen.cwd)).toBe(false);
    expect(seen.env).not.toContain('ANTHROPIC_API_KEY');
    expect(seen.env).toContain('CLAUDE_CONFIG_DIR');
    expect(seen.input).toMatch(/\[system\][\s\S]*\[user\][\s\S]*what is ERZA\?/);
    expect(seen.args.join(' ')).not.toContain('what is ERZA?');
  });

  it('a reply that is not a decision leads to the clarifying question, not an action', async () => {
    const fake = fakeCli(`process.stdout.write(JSON.stringify({ is_error: false, result: 'Sure, happy to help' }));`);
    expect((await decide(service('claude', fake.script), 'open models', catalog, null, decideOptions)).fallback).toBe('failed');
  });

  it('plain text comes back as text', async () => {
    const fake = fakeCli(`process.stdout.write(JSON.stringify({ is_error: false, result: 'hi' }));`);
    expect(await service('claude', fake.script).complete([{ role: 'user', content: 'say hi' }])).toBe('hi');
    expect(fake.seen().args).not.toContain('--json-schema');
  });

  it('signed out is a sign-in failure; too slow is a timeout with the timeout words', async () => {
    const out = fakeCli(`process.stdout.write(JSON.stringify({ is_error: true, result: 'Not logged in · Please run /login' })); process.exit(1);`);
    expect(failureOf(await service('claude', out.script).complete([{ role: 'user', content: 'x' }]).catch((e) => e))).toBe('auth');
    const slow = fakeCli('setTimeout(() => {}, 15000);');
    const decided = await decide(service('claude', slow.script), 'what is ERZA?', catalog, null, { ...decideOptions, timeoutMs: 1_500 });
    expect(decided.failure).toBe('timeout');
    expect(modelDown('what is ERZA?', 'subscription:claude', decided.failure).text).toMatch(/did not answer in time/);
  });
});

describe('Codex subscription as the Chat model', () => {
  it('runs codex exec read-only, never asking, with its acting features off, its config and rules ignored, and no key', async () => {
    process.env.OPENAI_API_KEY = 'sk-never';
    process.env.CODEX_HOME = 'C:/own-codex';
    const fake = fakeCli(`fs.writeFileSync(out, JSON.stringify(${JSON.stringify(DECISION)}));`);
    const decided = await decide(service('codex', fake.script), 'what is ERZA?', catalog, null, decideOptions);
    expect(decided).toMatchObject({ fallback: null, decision: { route: 'answer' } });
    const seen = fake.seen();
    expect(seen.args[0]).toBe('exec');
    expect(after('--sandbox', seen.args)).toBe('read-only');
    expect(seen.args).toEqual(expect.arrayContaining(['approval_policy="never"', 'web_search="disabled"', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check']));
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use']) expect(seen.args.join(' ')).toContain(`--disable ${feature}`);
    expect(seen.args.join(' ')).not.toMatch(/dangerously|workspace-write|full-access|--add-dir/);
    expect(after('--cd', seen.args)).toBe(seen.cwd);
    expect(path.basename(seen.cwd)).toMatch(/^erza-chat-/);
    expect(Object.keys(seen.files)).toEqual(['reply-schema.json']);
    expect(JSON.parse(seen.files['reply-schema.json']!)).toMatchObject({ type: 'object', additionalProperties: false });
    expect(seen.env).not.toContain('OPENAI_API_KEY');
    expect(seen.env).toContain('CODEX_HOME');
  });

  it('a refused sign-in is auth, and the conversation Codex echoes never reaches the error', async () => {
    const fake = fakeCli(`process.stderr.write('user\\nmy private question about errors\\nERROR: unexpected status 401 Unauthorized\\n'); process.exit(1);`);
    const error = await service('codex', fake.script).complete([{ role: 'user', content: 'my private question about errors' }]).catch((e: Error) => e);
    expect(failureOf(error)).toBe('auth');
    expect((error as Error).message).not.toContain('private');
  });
});

describe('the Models page', () => {
  it('offers a subscription only when that program is installed and signed in', async () => {
    const app = makeApp();
    const chat = async () => (await app.json<ModelsResponse>('/api/models')).body.categories.find((c) => c.category === 'chat')!;
    expect((await chat()).subscriptions).toEqual([]);
    expect((await chat()).adapters).not.toContain('subscription');
    app.services.models.subscriptionReady = (r) => r === 'claude';
    expect((await chat()).subscriptions).toEqual([{ runtime: 'claude', label: 'Claude subscription' }]);
    const embeddings = (await app.json<ModelsResponse>('/api/models')).body.categories.find((c) => c.category === 'embeddings')!;
    expect(embeddings.subscriptions).toEqual([]);
  });

  it('a chosen subscription asks for consent before anything is sent, and says when the program is signed out', async () => {
    const app = makeApp();
    app.services.models.subscriptionReady = () => true;
    const saved = await app.json<ModelsResponse>('/api/models/chat', { method: 'PUT', body: { adapter: 'subscription', url: 'cli://claude' } });
    const chat = saved.body.categories.find((c) => c.category === 'chat')!;
    expect(chat).toMatchObject({ cloud: true, host: 'claude', consent: null, ready: false });
    expect(chat.problem).toMatch(/consent/);
    app.services.models.subscriptionReady = () => false;
    expect(app.services.models.status('chat').problem).toMatch(/Claude Code is not installed or not signed in/);
    await app.json('/api/models/chat/consent', { method: 'POST', body: {} });
    expect(app.services.models.chat()).toBeNull();
    app.services.models.subscriptionReady = () => true;
    expect(app.services.models.chat()?.id).toBe('subscription:claude');
    expect((await app.json('/api/models/chat', { method: 'PUT', body: { url: 'cli://other' } })).status).toBe(400);
  });
});
