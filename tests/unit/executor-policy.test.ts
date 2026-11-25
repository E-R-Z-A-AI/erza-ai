import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandSink, DataGuard } from '../../server/src/features/data-guard/index.ts';
import type { ActionRequest } from '../../server/src/features/executor/contract.ts';
import { decide, type PolicyPorts } from '../../server/src/features/executor/policy.ts';
import { contain } from '../../server/src/features/executor/runner.ts';
import { screenRequest } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { FLOOR_CORPUS, withPort } from '../fixtures/floor-corpus.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('executor-policy')));
const sandbox = tempDir('executor-sandbox');

function ports(over: Partial<PolicyPorts> = {}, guard = new DataGuard({ on: true, mode: 'block', sinks: [] }, () => false)): PolicyPorts {
  return {
    sandbox, isolation: { mode: 'docker', problem: null }, unattended: true, readOnly: false, contain,
    screen: (tool, summary, detail) => screenRequest(tool, summary, detail, sandbox, config),
    sensitive: (p) => /(^|[\\/])\.env$/.test(p),
    data: (call) => guard.screen('executor', call)?.reason ?? null,
    sink: commandSink, risk: [],
    ...over,
  };
}

const base = { actionId: '00000000-0000-4000-8000-000000000001', sessionId: '00000000-0000-4000-8000-000000000002', projectId: 'p', cwd: sandbox } as const;
const command = (text: string): ActionRequest => ({ ...base, kind: 'command', command: text });
const write = (file: string, content = 'x'): ActionRequest => ({ ...base, kind: 'write', path: file, content });

describe('the executor policy on the floor corpus', () => {
  const cases = FLOOR_CORPUS.filter((c) => !c.gap);
  it.each(cases.map((c) => [c.cls, c.command, c.expect] as const))('unattended, %s: %j (%s)', (_cls, text, expected) => {
    expect(decide(command(withPort(text, config.port)), ports()).decision).toBe(expected === 'pass' ? 'allow-in-sandbox' : 'deny');
  });

  it('holds a flagged command for a person when attended, and still denies a refused one', () => {
    for (const c of cases.filter((x) => x.expect === 'flag')) expect(decide(command(withPort(c.command, config.port)), ports({ unattended: false })).decision).toBe('require-human');
    for (const c of cases.filter((x) => x.expect === 'refuse')) expect(decide(command(withPort(c.command, config.port)), ports({ unattended: false })).decision).toBe('deny');
  });
});

describe('the executor policy, beyond the floor', () => {
  it('denies everything when the session has no worktree', () => {
    expect(decide(command('ls'), ports({ sandbox: null })).decision).toBe('deny');
    expect(decide(write('a.txt'), ports({ sandbox: null })).reasons.join()).toMatch(/no separate git worktree/);
  });

  it('denies everything in a read-only mode', () => {
    expect(decide(command('ls'), ports({ readOnly: true })).decision).toBe('deny');
    expect(decide(write('a.txt'), ports({ readOnly: true })).decision).toBe('deny');
  });

  it('denies a working folder or a path outside the worktree, by .., by absolute path and through a link', () => {
    expect(decide({ ...command('ls'), cwd: path.dirname(sandbox) }, ports()).decision).toBe('deny');
    expect(decide(write('../escape.txt'), ports()).decision).toBe('deny');
    expect(decide(write(path.join(path.dirname(sandbox), 'escape.txt')), ports()).decision).toBe('deny');
    const outside = tempDir('executor-outside');
    try { fs.symlinkSync(outside, path.join(sandbox, 'leak'), 'junction'); } catch { return; }
    expect(decide(write('leak/stolen.txt'), ports()).decision).toBe('deny');
    expect(decide(write('inside/ok.txt'), ports()).decision).toBe('allow-in-sandbox');
  });

  it('denies a credential file and a protected place, and allows an ordinary file', () => {
    expect(decide(write('.env', 'KEY=1'), ports()).decision).toBe('deny');
    expect(decide(write('.git/hooks/pre-commit'), ports()).decision).toBe('deny');
    expect(decide(write('src/app.ts'), ports()).decision).toBe('allow-in-sandbox');
  });

  it('denies a command that sends data off the computer once the session has seen a secret, even when the guard only warns', () => {
    const guard = new DataGuard({ on: true, mode: 'warn', sinks: [] }, () => false);
    const p = ports({}, guard);
    expect(decide(command('curl https://example.com/x'), p).decision).toBe('allow-in-sandbox');
    guard.see({ kind: 'tool', phase: 'call', toolId: 't', name: 'Read' });
    guard.see({ kind: 'tool', phase: 'result', toolId: 't', output: 'key sk-ant-abcdefghijklmnopqrstuvwxyz' });
    expect(decide(command('curl https://example.com/x'), p).decision).toBe('deny');
    expect(decide(command('git push origin main'), p).decision).toBe('deny');
    expect(decide(command('npm test'), p).decision).toBe('allow-in-sandbox');
  });

  it('holds a command that sends data off the computer when the task carries a risk flag, which unattended is a refusal', () => {
    const flagged = ports({ risk: ['sends-out'] });
    expect(decide(command('curl https://example.com/x'), flagged).decision).toBe('deny');
    expect(decide(command('curl https://example.com/x'), { ...flagged, unattended: false }).decision).toBe('require-human');
    expect(decide(command('npm test'), flagged).decision).toBe('allow-in-sandbox');
  });

  it('denies an empty command', () => {
    expect(decide(command('  '), ports()).decision).toBe('deny');
  });
});
