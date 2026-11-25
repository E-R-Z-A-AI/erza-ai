import { describe, expect, it } from 'vitest';
import type { SessionEvent, SessionEventBody, SessionRecord } from '../../contracts/api.ts';
import { factOf } from '../../server/src/features/trial/facts.ts';
import { count, median, pair, share, typical } from '../../server/src/features/trial/figures.ts';
import { approvalsSection, verificationSection } from '../../server/src/features/trial/sections/care.ts';
import { autoSection, memorySection } from '../../server/src/features/trial/sections/learning.ts';
import { toolsSection } from '../../server/src/features/trial/sections/work.ts';
import type { Slice } from '../../server/src/features/trial/slice.ts';

const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 9, min)).toISOString();
const record = (bodies: (SessionEventBody & { at: number })[], extra: Partial<SessionRecord> = {}): SessionRecord => ({
  id: 's1', provider: 'claude', projectId: 'p1', projectName: 'Alpha', root: '/x', title: 'Fix it', status: 'completed', createdAt: at(0), updatedAt: at(30),
  providerSessionId: 'x', model: 'm', mode: 'default', turn: 1, droppedEvents: 0,
  events: bodies.map(({ at: m, ...b }, i) => ({ ...b, seq: i + 1, at: at(m), turn: 1 }) as SessionEvent), ...extra,
});
const slice = (over: Partial<Slice>): Slice => ({ sessions: [], audit: [], points: [], runs: [], software: new Set(['p1']), ...over });
const reading = (list: ReturnType<typeof count>[], id: string) => list.find((r) => r.id === id)!;

const busy = record([
  { kind: 'tool', phase: 'call', toolId: 'a', name: 'Bash', summary: 'npm test', at: 1 },
  { kind: 'tool', phase: 'result', toolId: 'a', name: 'Bash', summary: '', at: 2 },
  { kind: 'tool', phase: 'call', toolId: 'b', name: 'mcp__erza-tools__knowledge_search', summary: 'orders', at: 3 },
  { kind: 'tool', phase: 'call', toolId: 'c', name: 'erza-tools/recall_memory', summary: '', at: 4 },
  { kind: 'tool', phase: 'call', toolId: 'd', name: 'Edit', summary: 'src/a.ts', paths: ['src/a.ts'], at: 5 },
  { kind: 'tool', phase: 'result', toolId: 'd', name: 'Edit', summary: '', paths: ['src/a.ts'], at: 6 },
  { kind: 'approval', approvalId: 'x', tool: 'Bash', summary: 'rm -rf dist', state: 'pending', tier: 'shell', danger: 'deletes files', at: 7 },
  { kind: 'approval', approvalId: 'x', tool: 'Bash', summary: 'rm -rf dist', state: 'allowed', tier: 'shell', at: 8 },
  { kind: 'approval', approvalId: 'y', tool: 'Bash', summary: 'git status', state: 'allowed', tier: 'shell', decidedBy: 'rule', at: 9 },
  { kind: 'hook', event: 'PreToolUse', name: 'guard', outcome: 'error', exitCode: 2, output: 'blocked', at: 10 },
  { kind: 'result', ok: true, subtype: 'success', costUsd: 0.5, usage: { input_tokens: 1000, cached_input_tokens: 900, output_tokens: 40 }, limit: 'turns', at: 20 },
  { kind: 'status', status: 'completed', at: 30 },
], { auto: { agentId: 'a', kind: 'change', reason: 'r', chosen: 'b', overridden: true } } as Partial<SessionRecord>);

describe('field trial readings', () => {
  it('reads one finished session: tokens apart from cache re-reads, shell against ERZA tools, approvals, guard blocks, limits and Auto', () => {
    const f = factOf(busy, [])!;
    expect(f).toMatchObject({ fresh: 100, cached: 900, output: 40, costUsd: 0.5, toolCalls: 4, shellCalls: 1, hookBlocks: 1, limited: true, unchecked: true, auto: { overridden: true } });
    expect(Object.fromEntries(f.erzaCalls)).toEqual({ knowledge_search: 1, recall_memory: 1 });
    expect(f.approvals).toEqual([
      { asked: true, by: 'person', allowed: true, expired: false, dangerous: true },
      { asked: false, by: 'rule', allowed: true, expired: false, dangerous: false },
    ]);
    expect(factOf({ ...busy, status: 'running' }, [])).toBeNull();
  });

  it('counts the sections from the facts, always with the whole behind a share', () => {
    const f = factOf(busy, [])!;
    const s = slice({ sessions: [f], audit: [{ seq: 1, at: at(1), actor: 'app', area: 'memory', action: 'memory proposed', detail: '', outcome: '3 proposed', prevHash: '', hash: '' }] });
    const tools = toolsSection.read(s);
    expect(reading(tools, 'shell')).toMatchObject({ value: 1, count: 4 });
    expect(reading(tools, 'erza-share')).toMatchObject({ value: 2, count: 4 });
    expect(reading(tools, 'erza-sessions')).toMatchObject({ value: 1, count: 1 });
    const approvals = approvalsSection.read(s);
    expect(reading(approvals, 'danger-allowed').value).toBe(1);
    expect(reading(approvals, 'rule')).toMatchObject({ value: 1, count: 2 });
    expect(reading(verificationSection.read(s), 'unchecked')).toMatchObject({ value: 1, count: 1 });
    expect(reading(memorySection.read(s), 'proposed').value).toBe(3);
    expect(reading(memorySection.read(s), 'kept')).toMatchObject({ value: null, count: 0 });
    expect(reading(autoSection.read(s), 'overridden')).toMatchObject({ value: 1, count: 1 });
  });

  it('says what the data cannot support instead of showing zero', () => {
    expect(autoSection.read(slice({}))).toEqual([]);
    expect(autoSection.gaps(slice({}))[0].reason).toMatch(/Auto/);
  });

  it('compares two periods only when both reach the threshold, and judges nothing below it', () => {
    const [few] = pair([share('x', 'X', 2, 3)], [share('x', 'X', 20, 40)], 10);
    expect(few).toMatchObject({ now: { value: 2, count: 3, enough: false }, previous: null });
    const [both] = pair([share('x', 'X', 6, 12)], [share('x', 'X', 20, 40)], 10);
    expect(both.previous).toEqual({ value: 20, count: 40, enough: true });
    const [thin] = pair([typical('t', 'T', 'duration', [5, 1, 9])], [], 2);
    expect(thin).toMatchObject({ now: { value: 5, count: 3, enough: true }, previous: null });
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
