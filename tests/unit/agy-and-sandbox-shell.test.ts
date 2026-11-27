import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionEventBody } from '../../contracts/api.ts';
import { agyModeUnsafe, agySettingsProblem, readAgySettings } from '../../server/src/features/sessions/providers/agy-settings.ts';
import { AGY_DESCRIPTOR, agyArgs, agyParser, createAgyProvider } from '../../server/src/features/sessions/providers/agy.ts';
import { createGeminiProvider } from '../../server/src/features/sessions/providers/gemini.ts';
import { geminiPolicy, geminiSystemSettings } from '../../server/src/features/sessions/providers/gemini-policy.ts';
import { grokArgs } from '../../server/src/features/sessions/providers/grok.ts';
import { grokDenyRules, grokShellAllowed } from '../../server/src/features/sessions/providers/grok-rules.ts';
import { dockerHealthy, resetDockerCheck, shellChoice } from '../../server/src/features/sessions/providers/sandbox-shell.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { outputChars: 500, summaryChars: 80 };
const fixture = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'cli-agents', name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const floor = { protectedPaths: ['.env'], dataDir: '/data/erza', writeOnly: [], insensitive: false };

describe('Antigravity CLI stream', () => {
  const parse = agyParser(limits);
  const all = fixture('agy-stream.jsonl').flatMap((l) => parse(l));

  it('opens the conversation once, joins text deltas, and shows each tool call and its result', () => {
    expect(all[0]).toEqual({ kind: 'init', providerSessionId: 'conv-1' });
    expect(all[1]).toEqual({ kind: 'text', text: 'Let me check.' });
    expect(all[2]).toMatchObject({ kind: 'tool', phase: 'call', toolId: '3', name: 'run_command', summary: 'run_command' });
    expect(all.filter((e) => e.kind === 'tool' && e.phase === 'call')).toHaveLength(2);
    expect(all.find((e) => e.kind === 'tool' && e.phase === 'result' && e.toolId === '3')).toMatchObject({ isError: false });
  });

  it('marks a refused tool as an error with the path it named, and reads usage from the result', () => {
    expect(all.find((e) => e.kind === 'tool' && e.phase === 'result' && e.toolId === '4')).toMatchObject({ isError: true, output: 'needs approval' });
    expect(all.find((e) => e.kind === 'tool' && e.phase === 'call' && e.toolId === '4')).toMatchObject({ paths: ['/repo/a.txt'] });
    expect(all.at(-1)).toEqual({ kind: 'result', ok: true, subtype: 'success', turns: 1, durationMs: 7160, usage: { input_tokens: 10415, output_tokens: 657, cached_input_tokens: 8113 } });
  });

  it('reports a mode that approves by itself so the run can be stopped', () => {
    const seen: string[] = [];
    agyParser(limits, (m) => seen.push(m))({ event: 'init', init: { permission_mode: 'always-proceed' } });
    agyParser(limits, (m) => seen.push(m))({ event: 'init', init: { permission_mode: 'request-review' } });
    expect(seen).toEqual(['always-proceed']);
    expect(['always-proceed', 'auto', 'proceed-in-sandbox'].every(agyModeUnsafe)).toBe(true);
    expect(['request-review', 'plan', 'accept-edits'].some(agyModeUnsafe)).toBe(false);
  });

  it('falls back to the response when no text was streamed, and reports an error status', () => {
    expect(agyParser(limits)({ event: 'result', result: { status: 'SUCCESS', response: 'Hi' } })[0]).toEqual({ kind: 'text', text: 'Hi' });
    expect(agyParser(limits)({ event: 'result', result: { status: 'ERROR', error: 'unknown model' } })).toEqual([{ kind: 'result', ok: false, subtype: 'error', text: 'unknown model' }]);
  });
});

describe('Antigravity CLI launch and refusals', () => {
  it('runs headless on stream input in plan mode, resuming by conversation', () => {
    const args = agyArgs({ mode: 'plan', resume: 'c1', effort: 'max' }, { model: 'm', sandbox: true });
    expect(args).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan', '--conversation', 'c1', '--effort', 'max', '--model', 'm', '--sandbox']));
    expect(args).not.toContain('-p');
  });

  it('offers plan mode only and runs a retired accept-edits mode as plan', () => {
    expect(AGY_DESCRIPTOR.modes.map((m) => m.value)).toEqual(['plan']);
    expect(agyArgs({ mode: 'accept-edits', resume: null }, { model: null, sandbox: false })).toEqual(expect.arrayContaining(['--mode', 'plan']));
  });

  it('refuses auto, skip-permissions and any unlisted mode, and keeps study on plan', () => {
    for (const mode of ['auto', 'yolo', 'always-proceed', '--dangerously-skip-permissions', 'default']) expect(() => agyArgs({ mode, resume: null }, { model: null, sandbox: false })).toThrow(/auto and --dangerously-skip-permissions are refused/);
    expect(agyArgs({ mode: 'accept-edits', study: true, resume: null }, { model: null, sandbox: false })).toEqual(expect.arrayContaining(['--mode', 'plan']));
    expect(agyArgs({ mode: 'accept-edits', resume: null }, { model: null, sandbox: false }).join(' ')).not.toMatch(/dangerously|auto/);
    expect(AGY_DESCRIPTOR.modes.every((m) => !m.dangerous) && !AGY_DESCRIPTOR.capabilities.approvals).toBe(true);
  });

  it('finds settings that would approve without asking, and nothing wrong in ordinary ones', () => {
    expect(agySettingsProblem({ toolPermission: 'always-proceed' })).toContain('without asking');
    expect(agySettingsProblem({ toolPermission: 'proceed-in-sandbox' })).not.toBeNull();
    expect(agySettingsProblem({ agentMode: 'auto' })).not.toBeNull();
    expect(agySettingsProblem({ permissions: { allow: ['write_file(src/)', 'command(git)'] } })).toContain('command(git)');
    expect(agySettingsProblem({ permissions: { allow: ['*'] } })).not.toBeNull();
    expect(agySettingsProblem({ toolPermission: 'request-review', permissions: { allow: ['write_file(src/)'], deny: ['command(rm -rf)'] } })).toBeNull();
    expect(agySettingsProblem(null)).toBeNull();
  });

  it('reads the settings file: missing is fine, broken is refused', () => {
    const dir = tempDir('agy');
    expect(readAgySettings(path.join(dir, 'none.json')).problem).toBeNull();
    fs.writeFileSync(path.join(dir, 'bad.json'), '{ nope');
    expect(readAgySettings(path.join(dir, 'bad.json')).problem).toContain('not valid JSON');
    fs.writeFileSync(path.join(dir, 'yolo.json'), JSON.stringify({ toolPermission: 'always-proceed' }));
    expect(readAgySettings(path.join(dir, 'yolo.json')).problem).toContain('always-proceed');
  });

  const turn = (dir: string, mode = 'plan'): { ctx: TurnContext; out: SessionEventBody[] } => {
    const out: SessionEventBody[] = [];
    return { out, ctx: { root: dir, prompt: 'do it', mode, resume: null, mcpServers: [], signal: new AbortController().signal, emit: (e) => out.push(e), requestApproval: async () => ({ allow: false, reason: '' }) } };
  };
  const adapter = (dir: string, script: string, settings?: unknown) => {
    const exe = path.join(dir, 'agy.js');
    fs.writeFileSync(exe, script);
    const settingsFile = path.join(dir, 'settings.json');
    if (settings !== undefined) fs.writeFileSync(settingsFile, JSON.stringify(settings));
    return createAgyProvider({ agentEnv: passEnv, executable: () => exe, model: null, limits, models: async () => ({ models: [], problem: null }), sandbox: false, settingsFile });
  };

  it('does not start when the person\'s settings approve commands, naming the file', async () => {
    const dir = tempDir('agy-run');
    const { ctx, out } = turn(dir);
    await expect(adapter(dir, 'throw new Error("must not run")', { toolPermission: 'always-proceed' }).runTurn(ctx)).rejects.toThrow(/did not start Antigravity CLI.*settings\.json/);
    expect(out).toEqual([]);
  });

  it('sends the prompt as one stream message and stops a run whose init reports an approving mode', async () => {
    const dir = tempDir('agy-run');
    const script = 'process.stdin.on("data",(d)=>{console.log(JSON.stringify({event:"init",init:{permission_mode:"always-proceed"}}));console.error(String(d).trim());setInterval(()=>{},1000);});';
    const { ctx, out } = turn(dir);
    await adapter(dir, script).runTurn(ctx);
    expect(out.map((e) => e.kind)).toEqual(['error', 'result']);
    expect(out[1]).toMatchObject({ ok: false, subtype: 'refused' });
  });

  it('runs a clean turn through the shared runner', async () => {
    const dir = tempDir('agy-run');
    const script = 'process.stdin.on("data",()=>{console.log(JSON.stringify({event:"init",init:{permission_mode:"request-review"}}));console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",response:"ok"}}));});';
    const { ctx, out } = turn(dir);
    await adapter(dir, script).runTurn(ctx);
    expect(out).toEqual([{ kind: 'text', text: 'ok' }, { kind: 'result', ok: true, subtype: 'success' }]);
  });

  it('says so in the session when a stored accept-edits choice runs as plan', async () => {
    const dir = tempDir('agy-run');
    const script = 'process.stdin.on("data",()=>{console.log(JSON.stringify({event:"result",result:{status:"SUCCESS",response:"ok"}}));});';
    const { ctx, out } = turn(dir, 'accept-edits');
    await adapter(dir, script).runTurn(ctx);
    expect(out[0]).toEqual({ kind: 'log', text: expect.stringContaining('Antigravity only plans here: ERZA cannot check its file edits.') });
    expect(AGY_DESCRIPTOR.modes[0]!.note).toContain('Antigravity only plans here: ERZA cannot check its file edits.');
  });

  it('never presents plan mode as read-only: it may still run commands ERZA cannot check', () => {
    const plan = AGY_DESCRIPTOR.modes.find((m) => m.value === AGY_DESCRIPTOR.study!.mode)!;
    expect(plan.unchecked).toBe('Plan mode: Antigravity may still run commands; ERZA cannot check them.');
    expect(AGY_DESCRIPTOR.study!.enforced).toBe(false);
    expect(AGY_DESCRIPTOR.study!.limit).toContain('may still run commands');
    expect(JSON.stringify(AGY_DESCRIPTOR)).not.toMatch(/works read-only|read-only by agy/);
  });
});

describe('shell only inside a sandbox that works', () => {
  const base = { requested: true, dockerOk: true, policyReachable: true };

  it('offers the shell only with the sandbox requested, Docker healthy and the policy reachable', () => {
    expect(shellChoice(base)).toEqual({ sandbox: true, shell: true, note: null });
    expect(shellChoice({ ...base, requested: false })).toEqual({ sandbox: false, shell: false, note: null });
    expect(shellChoice({ ...base, dockerOk: false })).toMatchObject({ sandbox: false, shell: false, note: expect.stringContaining('Docker is not answering') });
    expect(shellChoice({ ...base, policyReachable: false })).toMatchObject({ sandbox: true, shell: false, note: expect.stringContaining('Windows path') });
    expect(shellChoice({ ...base, study: true })).toMatchObject({ sandbox: true, shell: false });
  });

  it('Gemini policy: no sandbox keeps the shell denied, a sandbox allows it below the deny list, web stays denied in both', () => {
    const closed = geminiPolicy(floor, false);
    expect(closed).toMatch(/toolName = \["run_shell_command", "web_fetch", "google_web_search"\]\ndecision = "deny"/);
    expect(closed).not.toContain('decision = "allow"');
    expect(geminiSystemSettings(false)).toMatchObject({ tools: { exclude: ['run_shell_command', 'web_fetch', 'google_web_search'] } });

    const open = geminiPolicy(floor, true);
    expect(open).toMatch(/toolName = \["web_fetch", "google_web_search"\]\ndecision = "deny"/);
    expect(open).toMatch(/toolName = "run_shell_command"\ncommandPrefix = \["git push", "curl", "wget", "ssh", "scp", "sftp", "nc"\]\ndecision = "deny"\npriority = 999/);
    expect(open).toMatch(/toolName = "run_shell_command"\ndecision = "allow"\npriority = 500/);
    expect(geminiSystemSettings(true)).toMatchObject({ tools: { exclude: ['web_fetch', 'google_web_search'] }, security: { disableYoloMode: true } });
  });

  const run = (sandbox: boolean, healthy: boolean, platform = process.platform) => {
    const dir = tempDir('gem-shell');
    const files: Record<string, string> = {};
    const exe = path.join(dir, 'gemini.js');
    fs.writeFileSync(exe, `const fs=require('fs');const a=process.argv.slice(2);const p=a[a.indexOf('--admin-policy')+1];console.log(JSON.stringify({type:'result',status:'success',stats:{}}));fs.writeFileSync(${JSON.stringify(path.join(dir, 'seen.json'))},JSON.stringify({args:a,policy:fs.readFileSync(p,'utf8'),mounts:process.env.SANDBOX_MOUNTS,sandboxEnv:process.env.SANDBOX_ENV}));`);
    const provider = createGeminiProvider({ agentEnv: passEnv, executable: () => exe, model: null, limits, models: async () => ({ models: [], problem: null }), runDir: path.join(dir, 'runs'), sandbox, dockerHealthy: async () => healthy, floor });
    const out: SessionEventBody[] = [];
    const ctx: TurnContext = { root: dir, prompt: 'x', mode: 'auto_edit', resume: null, mcpServers: [], signal: new AbortController().signal, emit: (e) => out.push(e), requestApproval: async () => ({ allow: false, reason: '' }) };
    return { provider, ctx, out, seen: () => JSON.parse(fs.readFileSync(path.join(dir, 'seen.json'), 'utf8')) as { args: string[]; policy: string; mounts?: string; sandboxEnv?: string }, files, platform };
  };

  it('Gemini turn without a sandbox: shell denied, no sandbox flag', async () => {
    const r = run(false, true);
    await r.provider.runTurn(r.ctx);
    expect(r.seen().policy).toContain('"run_shell_command", "web_fetch"');
    expect(r.seen().args).not.toContain('--sandbox');
  });

  it('Gemini turn with the sandbox but an unhealthy Docker: shell denied, sandbox dropped, reason logged', async () => {
    const r = run(true, false);
    await r.provider.runTurn(r.ctx);
    expect(r.seen().args).not.toContain('--sandbox');
    expect(r.seen().policy).not.toContain('decision = "allow"');
    expect(r.out.some((e) => e.kind === 'log' && e.text.includes('Docker is not answering'))).toBe(true);
  });

  it.runIf(process.platform !== 'win32')('Gemini turn with the sandbox and a healthy Docker: shell allowed, policy mounted into the container', async () => {
    const r = run(true, true);
    await r.provider.runTurn(r.ctx);
    const seen = r.seen();
    expect(seen.args).toContain('--sandbox');
    expect(seen.policy).toContain('decision = "allow"');
    expect(seen.mounts).toMatch(/:ro$/);
    expect(seen.sandboxEnv).toContain('GEMINI_CLI_SYSTEM_SETTINGS_PATH=');
  });

  it.runIf(process.platform === 'win32')('Gemini turn on Windows with the sandbox: shell stays denied because the policy cannot be mounted', async () => {
    const r = run(true, true);
    await r.provider.runTurn(r.ctx);
    expect(r.seen().args).toContain('--sandbox');
    expect(r.seen().policy).not.toContain('decision = "allow"');
  });

  it('Grok: the shell is allowed only in the workspace or strict profile on Linux or macOS, and never in study', () => {
    expect(grokShellAllowed('workspace', false, 'linux')).toBe(true);
    expect(grokShellAllowed('strict', false, 'darwin')).toBe(true);
    for (const profile of ['', 'off', 'read-only', 'devbox', 'custom']) expect(grokShellAllowed(profile, false, 'linux')).toBe(false);
    expect(grokShellAllowed('workspace', false, 'win32')).toBe(false);
    expect(grokShellAllowed('workspace', true, 'linux')).toBe(false);
  });

  it('Grok rules: denied outright without the sandbox, allowed beneath a deny list with it', () => {
    expect(grokDenyRules(['.env'], '/d', false)).toContain('Bash');
    const open = grokDenyRules(['.env'], '/d', true);
    expect(open).not.toContain('Bash');
    expect(open).toEqual(expect.arrayContaining(['Bash(git push *)', 'Bash(curl *)', 'Bash(ssh *)']));
    const args = grokArgs({ mode: 'acceptEdits', resume: null }, { model: null, promptFile: 'p', sessionId: 's', denyRules: open, allowRules: ['Bash'], sandbox: 'workspace' });
    expect(args).toEqual(expect.arrayContaining(['--allow', 'Bash', '--sandbox', 'workspace', '--disable-web-search']));
    expect(grokArgs({ mode: 'plan', resume: null }, { model: null, promptFile: 'p', sessionId: 's', denyRules: ['Bash'], sandbox: '' })).not.toContain('--allow');
  });
});

describe('docker health check', () => {
  beforeEach(() => resetDockerCheck());
  const fake = (body: string) => { const file = path.join(tempDir('docker'), 'docker'); fs.writeFileSync(file, ['#!/bin/sh', body, ''].join(String.fromCharCode(10)), { mode: 0o755 }); return file; };

  it.runIf(process.platform !== 'win32')('is healthy when the daemon answers with a version, and not when it fails or prints nothing', async () => {
    expect(await dockerHealthy({ command: fake('echo 29.0.0'), timeoutMs: 5000, cacheMs: 0 })).toBe(true);
    expect(await dockerHealthy({ command: fake('exit 1'), timeoutMs: 5000, cacheMs: 0 })).toBe(false);
    expect(await dockerHealthy({ command: fake('exit 0'), timeoutMs: 5000, cacheMs: 0 })).toBe(false);
  });

  it('is not healthy when the program is missing or answers an error, and keeps its answer for cacheMs', async () => {
    expect(await dockerHealthy({ command: path.join(tempDir('none'), 'no-docker'), timeoutMs: 5000, cacheMs: 0 })).toBe(false);
    expect(await dockerHealthy({ command: process.execPath, timeoutMs: 5000, cacheMs: 0 })).toBe(false);
    const first = dockerHealthy({ command: process.execPath, timeoutMs: 5000, cacheMs: 60_000 });
    expect(dockerHealthy({ command: process.execPath, timeoutMs: 5000, cacheMs: 60_000 })).toBe(first);
  });
});
