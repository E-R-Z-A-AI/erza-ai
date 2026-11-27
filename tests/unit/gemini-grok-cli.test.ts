import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEventBody } from '../../contracts/api.ts';
import { cliCommand, resolveCli } from '../../server/src/shared/cli-binary.ts';
import { runCliProcess } from '../../server/src/features/sessions/providers/cli-run.ts';
import { createGeminiProvider, GEMINI_DESCRIPTOR, geminiArgs, geminiParser } from '../../server/src/features/sessions/providers/gemini.ts';
import { geminiPolicy, geminiSystemSettings } from '../../server/src/features/sessions/providers/gemini-policy.ts';
import { createGrokProvider, GROK_DESCRIPTOR, grokArgs, grokParser } from '../../server/src/features/sessions/providers/grok.ts';
import { grokDenyRules } from '../../server/src/features/sessions/providers/grok-rules.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { outputChars: 500, summaryChars: 80 };
const lines = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'cli-agents', name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const run = (parse: (l: Record<string, unknown>) => SessionEventBody[], name: string) => lines(name).flatMap((l) => parse(l));

describe('Gemini CLI stream', () => {
  const events = run(geminiParser(limits), 'gemini-stream.jsonl');

  it('opens the session with its id and model, and joins assistant deltas before the next tool call', () => {
    expect(events[0]).toEqual({ kind: 'init', providerSessionId: '5f1b7c3e-8a52-4d0e-9c1a-0b6d2f4e7a11', model: 'gemini-4-argon' });
    expect(events[1]).toEqual({ kind: 'text', text: 'I will read the file first.' });
    expect(events[2]).toMatchObject({ kind: 'tool', phase: 'call', name: 'read_file', summary: 'README.md' });
  });

  it('names a result by its call, marks the refused edit as an error and carries the file path', () => {
    const edit = events.find((e) => e.kind === 'tool' && e.phase === 'call' && e.name === 'replace');
    expect(edit).toMatchObject({ paths: ['README.md'] });
    const refused = events.find((e) => e.kind === 'tool' && e.phase === 'result' && e.toolId === 'replace-2');
    expect(refused).toMatchObject({ name: 'replace', isError: true });
  });

  it('turns a warning into a log line and the result into usage with cached tokens', () => {
    expect(events.some((e) => e.kind === 'log' && e.text === 'Loop detected')).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: 'result', ok: true, durationMs: 3200, usage: { input_tokens: 1400, output_tokens: 130, cached_input_tokens: 900 } });
    expect(events.at(-2)).toEqual({ kind: 'text', text: 'The edit was refused.' });
  });

  it('reports a failed turn with its error type and message', () => {
    const failed = geminiParser(limits)({ type: 'result', status: 'error', error: { type: 'FatalAuthenticationError', message: 'no key' }, stats: {} });
    expect(failed).toEqual([{ kind: 'result', ok: false, subtype: 'FatalAuthenticationError', text: 'no key' }]);
  });
});

describe('Gemini CLI launch', () => {
  const o = { model: 'gemini-4-argon', policyFile: '/run/policy.toml', sandbox: false };

  it('starts read-only by default, headless with stream-json, without extensions and with the admin policy', () => {
    const args = geminiArgs({ mode: 'plan', resume: null }, o);
    expect(args).toEqual(expect.arrayContaining(['--approval-mode', 'plan', '--output-format', 'stream-json', '--extensions', 'none', '--admin-policy', '/run/policy.toml', '--model', 'gemini-4-argon']));
  });

  it('refuses yolo and any mode it does not list, even when asked for by name', () => {
    for (const mode of ['yolo', 'default', '--yolo', '']) expect(() => geminiArgs({ mode, resume: null }, o)).toThrow(/auto-approve mode is refused/);
    expect(GEMINI_DESCRIPTOR.modes.every((m) => !m.dangerous)).toBe(true);
    expect(GEMINI_DESCRIPTOR.capabilities.approvals).toBe(false);
  });

  it('keeps study mode on plan whatever the session says, and never trusts the folder in it', () => {
    expect(geminiArgs({ mode: 'auto_edit', study: true, resume: null }, o).slice(0, 2)).toEqual(['--approval-mode', 'plan']);
    expect(geminiArgs({ mode: 'auto_edit', study: true, resume: null }, o)).not.toContain('--skip-trust');
  });

  it('trusts the folder only for an attended run, or an unattended one whose what-runs review is accepted', () => {
    expect(geminiArgs({ mode: 'auto_edit', resume: null }, o)).toContain('--skip-trust');
    expect(geminiArgs({ mode: 'auto_edit', resume: null, unattended: true }, o)).not.toContain('--skip-trust');
    expect(geminiArgs({ mode: 'auto_edit', resume: null, unattended: true, projectSettings: true }, o)).toContain('--skip-trust');
  });

  it('resumes by session id and can add the sandbox', () => {
    const args = geminiArgs({ mode: 'plan', resume: 'abc' }, { ...o, sandbox: true });
    expect(args).toEqual(expect.arrayContaining(['--resume', 'abc', '--sandbox']));
  });
});

describe('Gemini CLI admin policy', () => {
  const floor = { protectedPaths: ['.env', '.env.*', '!.env.example', '*.pem', 'C:/Users/me/.ssh', '.git/hooks'], dataDir: 'C:/Users/me/AppData/Local/erza', writeOnly: [], insensitive: true };
  const toml = geminiPolicy(floor);
  const patterns = [...toml.matchAll(/toolName = (.*)\nargsPattern = '(.*)'/g)].map((m) => ({ tool: m[1], re: new RegExp(m[2]) }));
  const blocks = (tool: string, args: Record<string, unknown>) => patterns.some((p) => p.tool.includes(tool) && p.re.test(JSON.stringify(args)));

  it('denies the shell and web tools outright, at the top priority', () => {
    expect(toml).toMatch(/toolName = \["run_shell_command", "web_fetch", "google_web_search"\]\ndecision = "deny"\npriority = 999/);
  });

  it('refuses a write to a protected name or folder, in either slash style and any letter case', () => {
    for (const file_path of ['.env', 'src/.env', 'C:\\proj\\.env.local', 'keys/server.pem', 'C:\\Users\\me\\.ssh\\id_rsa', 'c:/users/ME/.SSH/config', 'repo/.git/hooks/pre-commit', 'C:\\Users\\me\\AppData\\Local\\erza\\token']) {
      expect(blocks('write_file', { file_path, content: 'x' }), file_path).toBe(true);
    }
  });

  it('lets an ordinary write through and does not match a name inside another name', () => {
    for (const file_path of ['src/main.ts', 'docs/env.md', 'src/.environment', 'C:\\Users\\me\\sshkeys.txt', '.git/config-notes/readme.md']) {
      expect(blocks('write_file', { file_path, content: 'x' }), file_path).toBe(false);
    }
  });

  it('refuses a read that names the ERZA data folder', () => {
    expect(blocks('read_file', { file_path: 'C:\\Users\\me\\AppData\\Local\\erza\\api-provider-keys.json' })).toBe(true);
    expect(blocks('read_file', { file_path: 'src/index.ts' })).toBe(false);
  });

  it('turns yolo and remembered approvals off at the system level, over the person\'s own settings', () => {
    expect(geminiSystemSettings()).toMatchObject({ security: { disableYoloMode: true, disableAlwaysAllow: true, enablePermanentToolApproval: false }, general: { defaultApprovalMode: 'default' }, tools: { exclude: expect.arrayContaining(['run_shell_command']) } });
  });
});

describe('Grok Build stream', () => {
  const events = run(grokParser(limits), 'grok-stream.jsonl');

  it('skips thoughts, joins text chunks and flushes them before a tool call or the end', () => {
    expect(events[0]).toMatchObject({ kind: 'tool', phase: 'call', name: 'read_file', summary: 'src/main.rs' });
    expect(events.filter((e) => e.kind === 'text')).toEqual([{ kind: 'text', text: 'Here is a summary' }]);
    expect(events.findIndex((e) => e.kind === 'text')).toBeLessThan(events.findIndex((e) => e.kind === 'tool' && e.toolId === 'call_2'));
  });

  it('shows a result for each finished call, with the failure reason and edit paths', () => {
    expect(events.find((e) => e.kind === 'tool' && e.phase === 'result' && e.toolId === 'call_1')).toMatchObject({ name: 'read_file', isError: false, output: '{"lines":42}' });
    expect(events.find((e) => e.kind === 'tool' && e.phase === 'result' && e.toolId === 'call_2')).toMatchObject({ isError: true, output: 'denied by rule' });
    expect(events.find((e) => e.kind === 'tool' && e.phase === 'call' && e.toolId === 'call_2')).toMatchObject({ paths: ['calc.py'] });
  });

  it('reads cost, turns, models and total input including the cache from the end event', () => {
    expect(events.at(-1)).toEqual({ kind: 'result', ok: true, subtype: 'end_turn', turns: 7, costUsd: 0.01268905, usage: { input_tokens: 48210, cached_input_tokens: 41000, output_tokens: 1893 }, models: ['grok-4.7'] });
  });

  it('reports an unfinished stop reason as a failure, and leaves cost out when xAI did not report it', () => {
    const [stopped] = grokParser(limits)({ type: 'end', stopReason: 'max_tokens', usage: { input_tokens: 5, output_tokens: 1 } });
    expect(stopped).toMatchObject({ kind: 'result', ok: false, subtype: 'max_tokens', text: 'Grok stopped: max_tokens.' });
    expect(stopped).not.toHaveProperty('costUsd');
  });

  it('shows the sign-in error a run prints when nothing is signed in', () => {
    const [error] = run(grokParser(limits), 'grok-error.jsonl');
    expect(error).toMatchObject({ kind: 'error' });
    expect((error as { message: string }).message).toContain('grok login');
  });
});

describe('Grok Build launch', () => {
  const t = { model: 'grok-4.7', promptFile: '/run/prompt.txt', sessionId: '11111111-1111-4111-8111-111111111111', denyRules: ['Bash'], sandbox: '' };

  it('runs headless on the prompt file in plan mode, with web tools off and the deny rules', () => {
    const args = grokArgs({ mode: 'plan', resume: null }, t);
    expect(args).toEqual(expect.arrayContaining(['--prompt-file', '/run/prompt.txt', '--output-format', 'streaming-json', '--permission-mode', 'plan', '--disable-web-search', '--deny', 'Bash', '--model', 'grok-4.7', '--session-id', t.sessionId]));
    expect(args).not.toContain('-p');
  });

  it('never passes always-approve and refuses every mode that is not listed', () => {
    for (const mode of ['bypassPermissions', 'yolo', 'auto', 'dontAsk', 'default']) expect(() => grokArgs({ mode, resume: null }, t)).toThrow(/always-approve is refused/);
    for (const args of [grokArgs({ mode: 'acceptEdits', resume: null }, t), grokArgs({ mode: 'plan', study: true, resume: null }, t)]) {
      expect(args.join(' ')).not.toMatch(/always-approve|--yolo|bypassPermissions/);
    }
    expect(GROK_DESCRIPTOR.modes.every((m) => !m.dangerous)).toBe(true);
  });

  it('passes the effort the session chose, resumes by id, and keeps study mode on plan', () => {
    const args = grokArgs({ mode: 'acceptEdits', resume: 'abc', effort: 'xhigh' }, { ...t, sandbox: 'read-only' });
    expect(args).toEqual(expect.arrayContaining(['--reasoning-effort', 'xhigh', '--resume', 'abc', '--sandbox', 'read-only']));
    expect(args).not.toContain('--session-id');
    expect(grokArgs({ mode: 'acceptEdits', study: true, resume: null }, t)).toEqual(expect.arrayContaining(['--permission-mode', 'plan']));
  });

  it('denies the shell, edits to protected places and reads of the data folder in Grok\'s own rule syntax', () => {
    expect(grokDenyRules(['.env', '!.env.example', 'C:\\Users\\me\\.ssh', '.git/hooks'], 'C:\\data\\erza')).toEqual([
      'Edit(**/.env)', 'Edit(C:/Users/me/.ssh/**)', 'Edit(**/.git/hooks/**)', 'Read(**/.env)', 'Read(C:/Users/me/.ssh/**)', 'Read(**/.git/hooks/**)', 'Edit(C:/data/erza/**)', 'Read(C:/data/erza/**)', 'Bash',
    ]);
  });
});

describe('headless process runner', () => {
  const script = (body: string) => { const file = path.join(tempDir('cli-run'), 'fake.js'); fs.writeFileSync(file, body); return file; };
  const collect = async (body: string, parse = (l: Record<string, unknown>): SessionEventBody[] => (l.type === 'end' ? [{ kind: 'result', ok: true, subtype: 'end_turn' }] : [{ kind: 'text', text: String(l.t) }]), signal = new AbortController().signal) => {
    const out: SessionEventBody[] = [];
    const launch = cliCommand(script(body), []);
    await runCliProcess({ signal, emit: (e) => out.push(e) }, { ...launch, cwd: process.cwd(), env: process.env, stdin: 'the prompt' }, parse, 'Fake CLI', 200);
    return out;
  };

  it('parses one JSON event per line, logs a line that is not JSON and reads the prompt from stdin', async () => {
    const out = await collect(`process.stdin.on('data', (d) => { console.log(JSON.stringify({ t: String(d) })); console.log('plain notice'); console.log(JSON.stringify({ type: 'end' })); });`);
    expect(out).toEqual([{ kind: 'text', text: 'the prompt' }, { kind: 'log', text: 'plain notice' }, { kind: 'result', ok: true, subtype: 'end_turn' }]);
  });

  it('turns an exit without a result into a failed result with the last stderr line', async () => {
    const out = await collect(`console.error('first'); console.error('Not signed in'); process.exit(1);`);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'result', ok: false, subtype: 'exited' });
    expect((out[0] as { text: string }).text).toContain('Not signed in');
  });

  it('stops the process when the turn is cancelled and emits nothing more', async () => {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 300);
    const out = await collect(`console.log(JSON.stringify({ t: 'started' })); setInterval(() => {}, 1000);`, undefined, abort.signal);
    expect(out).toEqual([{ kind: 'text', text: 'started' }]);
  });

  it('never lets a process that was already cancelled run', async () => {
    const abort = new AbortController();
    abort.abort();
    const started = Date.now();
    await collect('setInterval(() => {}, 1000);', undefined, abort.signal);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it('logs a line its parser cannot read and keeps reading', async () => {
    const parse = (l: Record<string, unknown>): SessionEventBody[] => { if (l.t === 'bad') throw new Error('odd shape'); return l.type === 'end' ? [{ kind: 'result', ok: true, subtype: 'end_turn' }] : [{ kind: 'text', text: String(l.t) }]; };
    const out = await collect("console.log(JSON.stringify({ t: 'bad' })); console.log(JSON.stringify({ t: 'ok' })); console.log(JSON.stringify({ type: 'end' }));", parse);
    expect(out.map((e) => e.kind)).toEqual(['log', 'text', 'result']);
    expect(out[0]).toMatchObject({ text: expect.stringContaining('odd shape') });
  });
});

describe('finding the programs', () => {
  it('prefers the configured path and starts a .js entry through Node', () => {
    expect(resolveCli({ configured: '/x/gemini', name: 'gemini' })).toBe('/x/gemini');
    expect(cliCommand('/x/gemini.js', ['--version'])).toEqual({ command: process.execPath, args: ['/x/gemini.js', '--version'] });
    expect(cliCommand('/x/grok.exe', ['--version'])).toEqual({ command: '/x/grok.exe', args: ['--version'] });
  });

  it('is missing when nothing is configured, on PATH or at a fallback', () => {
    expect(resolveCli({ configured: null, name: 'no-such-program-erza', fallbacks: [path.join(tempDir('none'), 'grok')] })).toBeNull();
  });

  it('lists the two runtimes with their own modes and no approvals', () => {
    const adapters = [createGeminiProvider({ agentEnv: passEnv, executable: () => null, model: null, limits, models: async () => ({ models: [], problem: null }), runDir: tempDir('r'), sandbox: false, dockerHealthy: async () => true, floor: { protectedPaths: [], dataDir: '/d', writeOnly: [], insensitive: false } }), createGrokProvider({ agentEnv: passEnv, executable: () => null, model: null, limits, models: async () => ({ models: [], problem: null }), runDir: tempDir('r'), sandbox: '', protectedPaths: [], writeOnly: [], dataDir: '/d' })];
    expect(adapters.map((a) => a.descriptor.id)).toEqual(['gemini', 'grok']);
    expect(adapters.every((a) => !a.descriptor.capabilities.approvals && a.descriptor.defaultMode === 'plan')).toBe(true);
  });
});
