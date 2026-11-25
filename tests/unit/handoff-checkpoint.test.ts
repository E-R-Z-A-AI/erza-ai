import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent, SessionRecord } from '../../contracts/api.ts';
import { autoHandoff } from '../../server/src/features/sessions/auto-handoff.ts';
import { blindTurns } from '../../server/src/features/sessions/blind.ts';
import { checkpoint, commandsRun } from '../../server/src/features/sessions/checkpoint.ts';

const at = '2026-01-01T00:00:00.000Z';
const ev = (e: object, seq: number) => ({ ...e, seq, at, turn: 1 }) as SessionEvent;
const result = (ok: boolean, seq: number, context?: { used: number; window: number }) => ev({ kind: 'result', ok, subtype: 'success', ...(context ? { context } : {}) }, seq);
const limits = { handoffHashBytes: 100, handoffCommandLimit: 2, handoffFileLimit: 10 };

describe('blind turns', () => {
  it('counts successful results since the last reading', () => {
    expect(blindTurns([result(true, 1, { used: 1, window: 10 }), result(true, 2), result(false, 3), result(true, 4)])).toBe(2);
    expect(blindTurns([result(true, 1), result(true, 2, { used: 1, window: 10 })])).toBe(0);
  });
});

describe('checkpoint', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-'));
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(root, 'big.txt'), 'x'.repeat(200));
  const record = {
    root, status: 'limited', events: [
      ev({ kind: 'prompt', text: 'build it' }, 1),
      ev({ kind: 'tool', phase: 'call', toolId: 't1', name: 'Bash', summary: 'npm test' }, 2),
      ev({ kind: 'tool', phase: 'result', toolId: 't1', name: 'Bash', summary: '', isError: true }, 3),
      ev({ kind: 'tool', phase: 'call', toolId: 't2', name: 'Bash', summary: 'ls' }, 4),
      ev({ kind: 'tool', phase: 'call', toolId: 't3', name: 'Read', summary: 'a.txt' }, 5),
      ev({ kind: 'approval', approvalId: 'x', tool: 'Bash', summary: 'rm -rf x', state: 'denied' }, 6),
    ],
  } as unknown as SessionRecord;

  it('pairs commands with their outcome', () => {
    expect(commandsRun(record)).toEqual([{ command: 'npm test', outcome: 'failed' }, { command: 'ls', outcome: 'no result' }]);
  });

  it('lists goal, open items, hashed files and commands', () => {
    const text = checkpoint(record, ['a.txt', 'big.txt', 'gone.txt'], limits);
    expect(text).toContain('Goal: build it');
    expect(text).toContain('Last request, not finished (session limited): build it');
    expect(text).toContain('Not allowed, so not done: Bash rm -rf x');
    expect(text).toContain('- a.txt 2cf24dba5fb0');
    expect(text).toContain('- big.txt too large to hash');
    expect(text).toContain('- gone.txt missing');
    expect(text).toContain('- npm test -> failed');
    expect(text).toContain('check this checkpoint against the worktree');
  });
});

describe('automatic handoff', () => {
  const run = (over: object, config: object = {}, chain: SessionRecord[] = []) => {
    const audit = vi.fn();
    const sessions = { get: (id: string) => chain.find((s) => s.id === id), descriptorFor: () => null, descriptor: () => null, create: vi.fn(() => ({ id: 'n' })), ceilingOf: () => ({ minutes: 5 }), dataGuard: () => ({ sources: () => [{ label: 'secret', source: 'a result of Read' }] }) };
    const registry = { get: () => ({ id: 'p', path: os.tmpdir() }) };
    const record = { id: 's', projectId: 'p', status: 'limited', contextFull: 0.8, provider: 'claude', mode: 'plan', events: [], ...over } as unknown as SessionRecord;
    autoHandoff({ config: { handoffAuto: true, handoffAutoMax: 1, ...config }, sessions, registry, audit } as never)(record, true);
    return { audit, sessions };
  };

  it('does nothing when off, attended, finished or already continued', () => {
    expect(run({}, { handoffAuto: false }).audit).not.toHaveBeenCalled();
    expect(run({ status: 'completed' }).audit).not.toHaveBeenCalled();
    expect(run({ contextFull: undefined }).audit).not.toHaveBeenCalled();
    expect(run({ handoffTo: 'n' }).audit).not.toHaveBeenCalled();
  });

  it('stops at the chain limit and says so', () => {
    const { audit } = run({ handoffFrom: 'a' }, {}, [{ id: 'a' } as SessionRecord]);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'automatic handoff skipped', outcome: 'skipped' }));
  });

  it('continues a schedule run under its own ceiling and carries the held labels', async () => {
    const { sessions } = run({ scheduleId: 'sch' }, { handoffAutoMax: 2, handoffHashBytes: 100, handoffCommandLimit: 2, handoffFileLimit: 10 });
    await new Promise((r) => setTimeout(r, 20));
    expect(sessions.create).toHaveBeenCalledWith(expect.anything(), 'claude', expect.any(String), 'plan', expect.objectContaining({
      unattended: true, scheduleId: 'sch', ceiling: { minutes: 5 }, heldLabels: [{ label: 'secret', source: 'a result of Read' }],
    }));
  });
});
