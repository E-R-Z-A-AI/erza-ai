import { describe, expect, it } from 'vitest';
import type { ProcessResult } from '../../server/src/shared/process.ts';
import { hostCheck, type HostCheckPort } from '../../server/src/features/workflows/engine/host-check.ts';
import type { HostCheck } from '../../server/src/features/workflows/engine/project-port.ts';
import { cardChange } from '../../server/src/features/workflows/nodes/project/project-accept/decide.ts';

const REF = 'S-001/T-001';
const FOLDER = '.agents/tasks/S-001-x/T-001-y';
const result = (o: Partial<ProcessResult>): ProcessResult => ({ outcome: 'exited', exitCode: 0, stdout: '', stderr: '', durationMs: 1, truncated: false, ...o });

interface World { enabled?: boolean; changed?: string[] | null; kit?: ProcessResult; report?: string | null; contract?: string | null; accept?: string[]; acceptJson?: string; copy?: boolean; scopes?: string | null; install?: ProcessResult }

function world(o: World = {}) {
  const log = { kit: [] as string[][], install: [] as string[], released: 0, audited: [] as string[] };
  const port: HostCheckPort = {
    enabled: () => o.enabled ?? true,
    copy: async () => (o.copy === false ? null : { cwd: 'C:/copy', release: async () => { log.released += 1; } }),
    changed: async () => (o.changed === undefined ? [] : o.changed),
    kit: async (_cwd, args) => { log.kit.push(args); return o.kit ?? result({}); },
    install: async (_cwd, command, dir) => { log.install.push(`${dir}: ${command}`); return o.install ?? result({}); },
    read: (_cwd, file) => (file.endsWith('scopes.json') ? o.scopes ?? null : file.endsWith('contract.json') ? (o.contract === undefined ? (o.acceptJson ?? '{}') : o.contract) : o.report === undefined ? '# r\n\n## Evidence\n- PASS dotnet test\n\n## Notes\nx' : o.report),
    timeoutMs: 1000, installTimeoutMs: 1000, evidenceChars: 60,
  };
  const check = hostCheck({
    port, runBranch: (id) => `card/run-${id}`,
    board: { get: async () => ({ links: { task: REF } }) as never },
    kit: { find: () => ({ ref: REF, contract: `${FOLDER}/CONTRACT.md`, accept: o.accept ?? ['dotnet test'], writes: [] }) as never, list: () => [] },
    audit: (r) => { log.audited.push(`${r.action}:${r.outcome}`); },
  });
  return { run: () => check({ runId: 'r1', projectId: 'p', cardId: 'c' }), log };
}

describe('the host check of a merged card', () => {
  it('runs only the kit accept for the card task in a throwaway copy, and a pass carries the evidence section', async () => {
    const w = world();
    expect(await w.run()).toEqual({ outcome: 'passed', ref: REF, evidence: '## Evidence\n- PASS dotnet test' });
    expect(w.log.kit).toEqual([['tasks', 'accept', REF]]);
    expect(w.log.released).toBe(1);
  });

  it('a failing exit is a failure with the evidence redacted and cut to the limit', async () => {
    const w = world({ kit: result({ exitCode: 1 }), report: `## Evidence\n- FAIL (1) x\n  key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n${'y'.repeat(200)}` });
    const out = (await w.run()) as Extract<HostCheck, { evidence: string }>;
    expect(out.outcome).toBe('failed');
    expect(out.evidence).not.toContain('sk-ant');
    expect(out.evidence.length).toBeLessThanOrEqual(60);
    expect(w.log.released).toBe(1);
  });

  it('runs the declared install commands of the folders the accept commands use before the kit accept, and a failed install stops the check', async () => {
    const scopes = JSON.stringify({ commands: { 'dash-install': { operation: 'install', command: 'npm ci', workingDirectory: 'clients/dashboard' }, 'admin-install': { operation: 'install', command: 'npm ci', workingDirectory: 'clients/admin' }, build: { operation: 'build', command: 'npm run build', workingDirectory: 'clients/dashboard' } } });
    const ok = world({ scopes, acceptJson: JSON.stringify({ accept: ['npm --prefix clients/dashboard run lint'] }) });
    expect((await ok.run()).outcome).toBe('passed');
    expect(ok.log.install).toEqual(['clients/dashboard: npm ci']);
    const bad = world({ scopes, acceptJson: JSON.stringify({ accept: ['npm --prefix clients/dashboard run lint'] }), install: result({ exitCode: 1, stderr: 'ENOTFOUND' }) });
    const out = (await bad.run()) as Extract<HostCheck, { evidence: string }>;
    expect(out.outcome).toBe('failed');
    expect(out.evidence).toContain('`npm ci`');
    expect(bad.log.kit).toEqual([]);
    expect(bad.log.released).toBe(1);
  });

  it('a timeout is its own outcome and the copy is still released', async () => {
    const w = world({ kit: result({ outcome: 'timeout', exitCode: null }) });
    expect(await w.run()).toEqual({ outcome: 'timeout', ref: REF });
    expect(w.log.released).toBe(1);
  });

  it('refuses, running nothing, when the agents changed the task contract or the kit scripts', async () => {
    const w = world({ changed: [`${FOLDER}/contract.json`] });
    const out = (await w.run()) as Extract<HostCheck, { outcome: 'refused' }>;
    expect(out.outcome).toBe('refused');
    expect(out.why).toContain('contract.json');
    expect(w.log.kit).toEqual([]);
    expect(w.log.audited).toContain('host check refused:refused');
  });

  it('refuses when git cannot compare, when the branch is gone and when there is no contract.json', async () => {
    for (const o of [{ changed: null }, { copy: false }, { contract: null }] as World[]) {
      const w = world(o);
      expect((await w.run()).outcome, JSON.stringify(o)).toBe('refused');
      expect(w.log.kit).toEqual([]);
    }
  });

  it('a kit that could not run the task is refused, not a failure of the card', async () => {
    const w = world({ kit: result({ exitCode: 2, stderr: 'no open task' }), report: null });
    expect(await w.run()).toMatchObject({ outcome: 'refused', why: expect.stringContaining('no open task') });
  });

  it('with host checks off it runs nothing and names the commands that still need the check', async () => {
    const w = world({ enabled: false, accept: ['a', 'b'] });
    expect(await w.run()).toEqual({ outcome: 'off', ref: REF, commands: ['a', 'b'] });
    expect(w.log.kit).toEqual([]);
  });

  it('a card with no kit task or no accept commands is left alone', async () => {
    expect(await world({ accept: [] }).run()).toEqual({ outcome: 'none' });
  });
});

describe('what the card gets for each outcome', () => {
  it('a pass goes to In review, a failure and a timeout back to To do, a refusal to Blocked', () => {
    expect(cardChange({ outcome: 'passed', ref: REF, evidence: 'ev' })).toMatchObject({ status: 'in_review', comment: expect.stringContaining('ev') });
    expect(cardChange({ outcome: 'failed', ref: REF, evidence: 'FAIL x' })).toMatchObject({ status: 'todo', comment: expect.stringContaining('FAIL x') });
    expect(cardChange({ outcome: 'timeout', ref: REF })).toMatchObject({ status: 'todo' });
    expect(cardChange({ outcome: 'refused', ref: REF, why: 'changed' })).toMatchObject({ status: 'blocked', reason: expect.stringContaining('changed') });
  });

  it('off only comments, saying the commands were not run here, and none changes nothing', () => {
    const off = cardChange({ outcome: 'off', ref: REF, commands: ['a', 'b'] })!;
    expect(off.status).toBeUndefined();
    expect(off.comment).toContain('not run on this computer');
    expect(off.comment).toContain('2 commands still need');
    expect(cardChange({ outcome: 'none' })).toBeNull();
  });
});
