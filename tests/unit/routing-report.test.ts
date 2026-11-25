import { describe, expect, it } from 'vitest';
import type { RoutingStamp } from '../../contracts/api.ts';
import { buildReport } from '../../server/src/features/routing/outcomes/report.ts';
import type { OutcomeRow, TaskLogRow } from '../../server/src/features/routing/index.ts';
import { failureOf } from '../../server/src/features/routing/task-log.ts';
import { harness } from '../support/routing.ts';

const NOW = Date.parse('2026-11-20T12:00:00Z');
const stamp = (over: Partial<RoutingStamp> = {}): RoutingStamp => ({
  decisionId: 'd', mode: 'on', source: 'card', policy: 'p', kind: 'change', size: 'M', critical: false, floor: 'standard', tier: 'standard', picked: 'claude:sonnet', pickedModel: 'claude-sonnet-5-5',
  chosen: 'claude:sonnet', chosenModel: 'claude-sonnet-5-5', overridden: false, legacy: 'claude', legacyModel: 'claude-fable-5-2', reasonCodes: [], reason: '', estimateUsd: 1, skippedCodes: [], decidedBy: 'rules', belowFloor: false, attempt: 1, ...over,
});
const row = (id: string, over: Partial<TaskLogRow> = {}, s: Partial<RoutingStamp> = {}): TaskLogRow => ({
  at: '2026-11-19T10:00:00Z', sessionId: id, projectId: 'p1', turn: 1, runtime: 'claude', profileId: 'claude:sonnet', model: 'claude-sonnet-5-5', mode: 'default', unattended: false, scheduleId: null, parentId: null, auto: null,
  outcome: 'completed', durationMs: 1, costUsd: 0.5, inputTokens: 100_000, outputTokens: 5_000, approvals: { asked: 0, allowed: 0, denied: 0, byErza: 0 }, routing: stamp({ item: { kind: 'card', id }, ...s }), source: 'card', failureKind: null, ...over,
});
const out = (sessionId: string, signal: OutcomeRow['signal']): OutcomeRow => ({ kind: 'outcome', at: '2026-11-19T11:00:00Z', sessionId, signal, detail: '' });

describe('the routing report', () => {
  const h = harness(undefined, { ACC_ROUTING_HISTORY_MIN: '2' });
  const policy = h.policy.effective();
  const build = (rows: TaskLogRow[], outcomes: OutcomeRow[]) => buildReport({ rows, outcomes, config: h.config, policy, catalog: h.deps.catalog(), projectId: null, days: 30, now: NOW });

  it('counts first pass, rework, cost per accepted result with review time, and coverage', () => {
    const r = build(
      [row('a'), row('b'), row('c'), row('d', { failureKind: 'start', outcome: 'failed', costUsd: 0, inputTokens: null, outputTokens: null }), row('e', { failureKind: 'work', outcome: 'failed' })],
      [out('a', 'approved'), out('b', 'approved'), out('b', 'review-rejected'), out('c', 'gate-blocked')],
    );
    expect(r).toMatchObject({ routed: 5, approved: 2, firstPass: 1, reworked: 2, startFailures: 1, workFailures: 1, turns: 5 });
    expect(r.firstPassRate).toBeCloseTo(1 / 3);
    expect(r.workFailureRate).toBeCloseTo(1 / 4);
    expect(r.reviewMinutes).toBe(8 * 1 + 8 * 2);
    expect(r.costPerAccepted).toBeCloseTo((2 + (24 * 50) / 60) / 2);
    expect(r.coverage.total).toBe(5);
    expect(r.savingAtMostUsd).toBeGreaterThan(0);
    expect(r.note).toMatch(/upper bound/);
  });

  it('reads too few to say under the history minimum, and counts overridden and below-floor starts', () => {
    const r = build([row('a', {}, { overridden: true, belowFloor: true, picked: 'claude:haiku' })], [out('a', 'approved')]);
    expect(r.cells[0]).toMatchObject({ rows: 1, enough: false });
    expect(r).toMatchObject({ overridden: 1, belowFloor: 1, changed: 1 });
  });

  it('is empty, not zero, with no rows', () => {
    const r = build([], []);
    expect(r.costPerAccepted).toBeNull();
    expect(r.firstPassRate).toBeNull();
  });

  it('ignores rows outside the window', () => {
    expect(build([row('old', { at: '2025-01-01T00:00:00Z' })], []).routed).toBe(0);
  });
});

describe('failureKind', () => {
  const rec = (status: string, events: object[]) => ({ status, turn: 1, events: events.map((e, i) => ({ seq: i, at: '', turn: 1, ...e })) }) as never;
  it('is start without a result or tool call, work after one, limit and budget from the stop', () => {
    const no = () => false;
    expect(failureOf(rec('failed', [{ kind: 'status', status: 'failed' }]), no)).toBe('start');
    expect(failureOf(rec('failed', [{ kind: 'tool', phase: 'call', toolId: 't', name: 'x', summary: '' }]), no)).toBe('work');
    expect(failureOf(rec('limited', [{ kind: 'result', ok: false, subtype: 's', limit: 'budget' }]), no)).toBe('budget');
    expect(failureOf(rec('limited', [{ kind: 'result', ok: false, subtype: 's', limit: 'turns' }]), no)).toBe('limit');
    expect(failureOf(rec('failed', [{ kind: 'error', message: 'usage limit' }]), () => true)).toBe('limit');
    expect(failureOf(rec('cancelled', []), no)).toBe('cancelled');
    expect(failureOf(rec('completed', []), no)).toBeNull();
  });
});
