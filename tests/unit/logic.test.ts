import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { claimsDone } from '../../contracts/api.ts';
import { classifyOperation, doctorStatus, hookStatus, summarizeTasks, verificationStatus } from '../../server/src/features/harness/status.ts';
import { HarnessOutputError, isOperationName, OPERATIONS, parseReport, requiresConfirmation, workflowInvocation, WRAPPER_COMMAND } from '../../server/src/features/harness/workflow.ts';
import { scriptPolicyEnv } from '../../server/src/features/harness/kit.ts';
import { canonicalFolder } from '../../server/src/features/projects/registry.ts';
import { describeProviderError } from '../../server/src/features/sessions/manager.ts';
import { createClaudeProvider, mapClaudeMessage as claudeMap } from '../../server/src/features/sessions/providers/claude.ts';
import { codexDescriptor, createCodexProvider, mapCodexEvent as codexMap } from '../../server/src/features/sessions/providers/codex.ts';
import { testCodexPolicy } from '../support/fixture.ts';
import { listField, sections, splitFrontmatter } from '../../server/src/shared/markdown.ts';
import { PathError, readText as readLimited, resolveInside } from '../../server/src/shared/paths.ts';
import type { ProcessResult } from '../../server/src/shared/process.ts';
import { allowedHost, tokenMatches } from '../../server/src/shared/security.ts';

const LIMITS = { outputChars: 4_000, summaryChars: 400 };
const mapClaudeMessage = (m: unknown) => claudeMap(m, LIMITS);
const mapCodexEvent = (e: unknown) => codexMap(e, LIMITS);
const readText = (root: string, file: string) => readLimited(root, file, 200_000);
const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: LIMITS, listTimeoutMs: 10_000, stopGraceMs: 1_000 });
const codex = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: LIMITS, transport: 'app-server', startupTimeoutMs: 1_000, stopGraceMs: 1_000, clientName: 'test' });

const minimal = {
  repository: 'r', generated: 'now', branch: 'main', head: 'abc', kit: 'v',
  doctor: { passed: true, errors: null, warnings: 'one warning', checked: { scopes: 1 } },
  tasks: { id: 'S-001/T-001', title: 'only task', state: 'review', owner: 'a', evidence: { status: 'fresh', when: '2026-11-10 10:00', recorded: 'ab', current: 'ab' }, tokens: 10, budget: 8000 },
  handoff: null,
  verification: null,
  knowledge: { files: 3, lines: 30, unreachable: null, largest: { path: '.agents/ROUTER.md', lines: 20 }, maxLines: 700 },
  hooks: [{ script: 'session-brief.ps1', event: 'SessionStart', claude: true, codex: false }],
};

const run = (over: Partial<ProcessResult>): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', durationMs: 1, truncated: false, ...over });

describe('report parsing', () => {
  it('turns PowerShell single values and nulls into arrays', () => {
    const r = parseReport(JSON.stringify(minimal));
    expect(r.doctor.errors).toEqual([]);
    expect(r.doctor.warnings).toEqual(['one warning']);
    expect(r.tasks).toHaveLength(1);
    expect(r.handoff).toEqual([]);
    expect(r.knowledge.largest[0].path).toBe('.agents/ROUTER.md');
  });
  it('tolerates a byte-order mark and text before the JSON', () => {
    expect(parseReport(`\uFEFFWARNING: something\n${JSON.stringify(minimal)}`).repository).toBe('r');
  });
  it('maps an unknown evidence status to unknown instead of failing', () => {
    const r = parseReport(JSON.stringify({ ...minimal, tasks: [{ ...minimal.tasks, evidence: { status: 'weird' } }] }));
    expect(r.tasks[0].evidence.status).toBe('unknown');
  });
  it('rejects output that is not a report', () => {
    expect(() => parseReport('no json here')).toThrow(HarnessOutputError);
    expect(() => parseReport('{"repository":"x"}')).toThrow(HarnessOutputError);
  });
});

describe('status interpretation never reads absence as success', () => {
  const report = parseReport(JSON.stringify(minimal));
  it('doctor', () => {
    expect(doctorStatus(null)).toBe('unknown');
    expect(doctorStatus(report)).toBe('warning');
    expect(doctorStatus({ ...report, doctor: { ...report.doctor, warnings: [] } })).toBe('verified');
    expect(doctorStatus({ ...report, doctor: { ...report.doctor, passed: false } })).toBe('failed');
  });
  it('evidence is owed only by tasks that claim to be finished', () => {
    expect(['review', 'done'].every(claimsDone)).toBe(true);
    expect(['active', 'claimed', 'draft', 'ready', 'blocked', 'cancelled', ''].some(claimsDone)).toBe(false);
  });
  it('verification', () => {
    expect(verificationStatus(null)).toBe('not-tested');
    const v = { started: 'x', head: null, passed: true, evidence: 'fresh' as const, results: [], skipped: [] };
    expect(verificationStatus(v)).toBe('verified');
    expect(verificationStatus({ ...v, evidence: 'stale' })).toBe('stale');
    expect(verificationStatus({ ...v, evidence: 'unknown' })).toBe('unknown');
    expect(verificationStatus({ ...v, passed: false })).toBe('failed');
  });
  it('hooks are configured or observed, never verified', () => {
    expect(hookStatus(false, true)).toBe('not-configured');
    expect(hookStatus(true, false)).toBe('configured');
    expect(hookStatus(true, true)).toBe('observed');
  });
  it('task summary counts claims without fresh evidence', () => {
    const r = { ...report, tasks: [...report.tasks, { ...report.tasks[0], id: 'S-001/T-002', evidence: { ...report.tasks[0].evidence, status: 'stale' as const } }] };
    expect(summarizeTasks(r)).toMatchObject({ total: 2, needsEvidence: 1 });
    expect(summarizeTasks(null)).toBeNull();
  });
});

describe('operation classification', () => {
  it('separates "found problems" from "could not run"', () => {
    expect(classifyOperation('doctor', run({ exitCode: 0 }), 'pwsh').status).toBe('passed');
    expect(classifyOperation('doctor', run({ exitCode: 1 }), 'pwsh').status).toBe('failed');
    expect(classifyOperation('doctor', run({ exitCode: 2 }), 'pwsh').status).toBe('error');
    expect(classifyOperation('verify-execute', run({ exitCode: 2, stdout: 'x\nNOTHING RAN: no command covers these paths. This is not a pass; exit 2.\n' }), 'pwsh').message).toBe('verify-execute ran nothing: no command covers these paths. This is not a pass; exit 2.');
    expect(classifyOperation('doctor', run({ exitCode: 2 }), 'pwsh').message).toContain('see the output');
    expect(classifyOperation('doctor', run({ outcome: 'not-found', exitCode: null }), 'pwsh').status).toBe('not-installed');
    expect(classifyOperation('doctor', run({ outcome: 'timeout', exitCode: null }), 'pwsh').status).toBe('timeout');
    expect(classifyOperation('doctor', run({ outcome: 'cancelled', exitCode: null }), 'pwsh').status).toBe('cancelled');
  });
});

describe('command allowlist', () => {
  it('accepts only the named operations', () => {
    expect(isOperationName('doctor')).toBe(true);
    for (const bad of ['doctor; rm -rf /', 'tasks accept', '__proto__', 'constructor', 'toString', '', 42, null]) expect(isOperationName(bad)).toBe(false);
  });
  it('asks for confirmation exactly where a run writes or executes project code', () => {
    const confirmed = Object.keys(OPERATIONS).filter((o) => requiresConfirmation(o as keyof typeof OPERATIONS));
    expect(confirmed.sort()).toEqual(['build-index', 'install-kit', 'replace-kit', 'sync-spec-index', 'update-kit', 'verify-execute', 'verify-full']);
  });
  it('never puts a path into PowerShell command text', () => {
    const root = 'C:\\it\u2019s\\repo';
    const win = workflowInvocation('pwsh', root, ['doctor', '-Json'], 'win32');
    expect(win.args).toEqual(['-NoProfile', '-NonInteractive', '-Command', `& { ${WRAPPER_COMMAND} }`, 'doctor', '-Json']);
    expect(win.args.join(' ')).not.toContain('it\u2019s');
    expect(win.env.ACC_WORKFLOW_SCRIPT).toBe(path.join(root, '.claude/scripts/workflow/workflow.ps1'));
    const nix = workflowInvocation('pwsh', "/home/it's/repo", ['doctor', '-Json'], 'linux');
    expect(nix.args).toEqual(['-NoProfile', '-NonInteractive', '-File', path.join("/home/it's/repo", '.claude/scripts/workflow/workflow.ps1'), 'doctor', '-Json']);
  });
  it('lets Windows PowerShell run the script file, and leaves PowerShell 7 as it is', () => {
    expect(workflowInvocation('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\PowerShell.EXE', 'C:\\repo', [], 'win32').env.PSExecutionPolicyPreference).toBe('Bypass');
    expect(scriptPolicyEnv('pwsh')).toEqual({});
    expect(scriptPolicyEnv('C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toEqual({});
  });
});

describe('paths', () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-unit-')));
  fs.mkdirSync(path.join(root, '.agents'));
  fs.writeFileSync(path.join(root, '.agents', 'a.md'), 'x');
  const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-outside-')));

  it('registers only existing absolute folders', () => {
    expect(canonicalFolder(root)).toBe(root);
    for (const bad of ['relative/path', '', '   ', `${root}\0x`, path.join(root, 'missing'), path.join(root, '.agents', 'a.md'), 42]) {
      expect(() => canonicalFolder(bad)).toThrow(PathError);
    }
  });
  it('keeps project reads inside the project', () => {
    expect(resolveInside(root, '.agents/a.md')).toBe(path.join(root, '.agents', 'a.md'));
    for (const bad of ['../x.md', '.agents/../../x.md', outside, 'C:\\Windows\\win.ini', '/etc/passwd', '', 'a\0b']) {
      expect(() => resolveInside(root, bad)).toThrow(PathError);
    }
  });
  it('refuses a link that leads out of the project', () => {
    const link = path.join(root, '.agents', 'escape');
    fs.writeFileSync(path.join(outside, 'secret.md'), 'secret');
    fs.symlinkSync(outside, link, 'junction');
    expect(() => resolveInside(root, '.agents/escape')).toThrow(PathError);
    expect(readText(root, path.join(link, 'secret.md'))).toBeNull();
    expect(readText(root, path.join(root, '.agents', 'a.md'))).toBe('x');
  });
  it('refuses a new file under a linked folder that leads out, and a dangling link', () => {
    const link = path.join(root, '.agents', 'out-dir');
    fs.symlinkSync(outside, link, 'junction');
    expect(() => resolveInside(root, '.agents/out-dir/new.md')).toThrow(PathError);
    expect(() => resolveInside(root, '.agents/out-dir/deep/new.md')).toThrow(PathError);
    expect(resolveInside(root, '.agents/missing/new.md')).toBe(path.join(root, '.agents', 'missing', 'new.md'));
    const dangling = path.join(root, '.agents', 'dangling');
    fs.symlinkSync(path.join(outside, 'gone'), dangling, 'junction');
    expect(() => resolveInside(root, '.agents/dangling')).toThrow(PathError);
    expect(() => resolveInside(root, '.agents/dangling/new.md')).toThrow(PathError);
  });
});

describe('local access control', () => {
  it('accepts only loopback hosts on the configured port', () => {
    expect(allowedHost('127.0.0.1:4517', 4517)).toBe(true);
    expect(allowedHost('localhost:4517', 4517)).toBe(true);
    for (const bad of [undefined, '127.0.0.1:80', 'evil.example:4517', '127.0.0.1.evil.example:4517', '0.0.0.0:4517']) expect(allowedHost(bad, 4517)).toBe(false);
  });
  it('compares tokens exactly', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    for (const bad of [undefined, '', 'ab', 'abcd', 'abd']) expect(tokenMatches('abc', bad)).toBe(false);
  });
});

describe('provider event mapping', () => {
  it('maps Claude SDK messages', () => {
    expect(mapClaudeMessage({ type: 'system', subtype: 'init', session_id: 's1', model: 'm', cwd: '/r', permissionMode: 'default', apiKeySource: 'none', tools: ['a', 'b'] })).toEqual([
      { kind: 'init', providerSessionId: 's1', model: 'm', cwd: '/r', permissionMode: 'default', authSource: 'none', tools: 2 },
    ]);
    expect(mapClaudeMessage({ type: 'system', subtype: 'hook_response', hook_event: 'PreToolUse', hook_name: 'PreToolUse:Edit', outcome: 'error', exit_code: 2, output: 'BLOCKED by x', stdout: '', stderr: '' })[0])
      .toMatchObject({ kind: 'hook', event: 'PreToolUse', exitCode: 2, output: 'BLOCKED by x' });
    const assistant = mapClaudeMessage({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/r/a.py' } }] } });
    expect(assistant).toEqual([{ kind: 'text', text: 'hi' }, { kind: 'tool', phase: 'call', toolId: 't1', name: 'Edit', summary: '/r/a.py', inputKey: expect.any(String), paths: ['/r/a.py'] }]);
    expect(mapClaudeMessage({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'echo > b.txt' } }] } })[0]).not.toHaveProperty('paths');
    expect(mapClaudeMessage({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: [{ type: 'text', text: 'denied' }] }] } })[0])
      .toMatchObject({ kind: 'tool', phase: 'result', toolId: 't1', isError: true, output: 'denied' });
    expect(mapClaudeMessage({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, total_cost_usd: 0.01, duration_ms: 900, result: 'done' })[0])
      .toMatchObject({ kind: 'result', ok: true, turns: 3, costUsd: 0.01, text: 'done' });
    expect(mapClaudeMessage({ type: 'result', subtype: 'error_max_turns', is_error: true, errors: ['too many'] })[0]).toMatchObject({ ok: false, text: 'too many' });
    expect(mapClaudeMessage({ type: 'stream_event' })).toEqual([]);
  });
  it('maps Codex SDK events', () => {
    expect(mapCodexEvent({ type: 'thread.started', thread_id: 'th1' })).toEqual([{ kind: 'init', providerSessionId: 'th1' }]);
    expect(mapCodexEvent({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'git status', aggregated_output: 'clean', exit_code: 0, status: 'completed' } })[0])
      .toMatchObject({ kind: 'tool', phase: 'result', name: 'command', isError: false, output: 'clean' });
    expect(mapCodexEvent({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'x', aggregated_output: '', exit_code: 1, status: 'failed' } })[0]).toMatchObject({ isError: true });
    expect(mapCodexEvent({ type: 'item.completed', item: { id: 'i3', type: 'file_change', changes: [{ path: 'a.py', kind: 'update' }], status: 'completed' } })[0]).toMatchObject({ summary: 'update a.py' });
    expect(mapCodexEvent({ type: 'item.completed', item: { id: 'i4', type: 'agent_message', text: 'ok' } })).toEqual([{ kind: 'text', text: 'ok' }]);
    expect(mapCodexEvent({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 2 } })[0]).toMatchObject({ kind: 'result', ok: true });
    expect(mapCodexEvent({ type: 'turn.failed', error: { message: 'boom' } })[0]).toMatchObject({ kind: 'result', ok: false, text: 'boom' });
    expect(mapCodexEvent({ type: 'item.updated', item: { type: 'agent_message', text: 'partial' } })).toEqual([]);
  });
  it('states capabilities honestly', () => {
    expect(claude.descriptor.capabilities).toEqual({ approvals: true, resume: true, cancel: true, hookEvents: true, mcp: true, skillAllowlist: true, mcpOnlyProject: true, compact: true, floorsTools: true, forcesAsk: true });
    expect(codex.descriptor.capabilities).toEqual({ approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true, skillAllowlist: false, mcpOnlyProject: false, compact: true });
    expect(codexDescriptor('sdk').capabilities.approvals).toBe(false);
    for (const p of [claude, codex]) expect(p.descriptor.modes.map((m) => m.value)).toContain(p.descriptor.defaultMode);
    expect(codex.descriptor.notice?.text).toMatch(/trusted in Codex \/hooks/);
  });
  it('classifies provider errors into actionable messages', () => {
    expect(describeProviderError(claude, new Error('Claude Code native binary not found at X'))).toMatch(/executable was not found/);
    expect(describeProviderError(codex, new Error('401 Unauthorized'))).toMatch(/not signed in.*codex login/);
    expect(describeProviderError(claude, new Error('something else'))).toMatch(/stopped with an error/);
    expect(describeProviderError(codex, new Error('request (112459 tokens) exceeds the available context size (32768 tokens); codex login'))).toMatch(/larger context setting/);
  });
  it('ignores provider payloads of an unexpected shape instead of throwing', () => {
    for (const odd of [null, undefined, 42, 'x', [], { type: 'assistant', message: { content: 'not a list' } }, { type: 'user', message: null }, { type: 'assistant', message: { content: [null, 7] } }]) {
      expect(() => mapClaudeMessage(odd)).not.toThrow();
    }
    for (const odd of [null, 42, { type: 'item.completed' }, { type: 'item.completed', item: { type: 'todo_list', items: 'x' } }]) expect(() => mapCodexEvent(odd)).not.toThrow();
  });
});

describe('contract display parsing', () => {
  it('reads frontmatter, inline lists and sections', () => {
    const { fields, body } = splitFrontmatter('---\r\nid: T-001\r\nwrites: [src/**, "docs/a b.md"]   # comment\r\n---\r\n## Goal\r\nDo it.\r\n## Acceptance\r\n- passes\r\n');
    expect(fields.id).toBe('T-001');
    expect(listField(fields.writes)).toEqual(['src/**', 'docs/a b.md']);
    expect(sections(body)).toEqual([{ heading: 'Goal', text: 'Do it.' }, { heading: 'Acceptance', text: '- passes' }]);
    expect(listField(undefined)).toEqual([]);
  });
});

describe('Claude usage', () => {
  it('counts cached input in the input total', async () => {
    const { tokenUsage } = await import('../../server/src/features/sessions/providers/claude.ts');
    expect(tokenUsage({ input_tokens: 44, output_tokens: 100, cache_read_input_tokens: 9000, cache_creation_input_tokens: 500 })).toEqual({ input_tokens: 9544, output_tokens: 100, cached_input_tokens: 9000 });
    expect(tokenUsage({ input_tokens: 5, output_tokens: 1 })).toEqual({ input_tokens: 5, output_tokens: 1 });
    expect(tokenUsage({})).toBeUndefined();
  });
});
