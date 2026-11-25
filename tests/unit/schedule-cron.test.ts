import { describe, expect, it } from 'vitest';
import { cadenceProblem, cleanCadence, dueSlots, nextDue } from '../../server/src/features/schedules/cadence.ts';
import { cronGapMinutes, cronLatest, cronNextRuns } from '../../server/src/features/schedules/cadence-cron.ts';
import { cadenceGate, cadenceRefusal } from '../../server/src/features/schedules/input.ts';
import type { Config } from '../../server/src/shared/config.ts';

const cron = (expr: unknown) => ({ kind: 'cron', expr });
const on = { min: 5, sample: 48, zone: 'UTC' };
const iso = (d: Date | null) => d?.toISOString();

describe('cron schedules', () => {
  it('accept five fields and nicknames, and refuse the rest with a reason', () => {
    for (const expr of ['*/5 * * * *', '0 9 * * 1-5', '@daily', '0 0 L * *']) expect(cadenceProblem(cron(expr), 720, on)).toBeNull();
    expect(cadenceProblem(cron('* * * * * *'), 720, on)).toMatch(/five fields/);
    expect(cadenceProblem(cron('0 0 1 1 * 2027'), 720, on)).toMatch(/five fields/);
    expect(cadenceProblem(cron('bad'), 720, on)).toMatch(/cannot be used/);
    expect(cadenceProblem(cron('61 * * * *'), 720, on)).toMatch(/cannot be used/);
    expect(cadenceProblem(cron(''), 720, on)).toMatch(/five fields/);
    expect(cadenceProblem(cron(42), 720, on)).toMatch(/five fields/);
    expect(cadenceProblem(cron('*/5 * * * *'), 720, { ...on, zone: 'Nope/Zone' })).toMatch(/cannot be used/);
    expect(cleanCadence({ kind: 'cron', expr: '  0  9 * *   *  ', extra: 1 } as never)).toEqual({ kind: 'cron', expr: '0 9 * * *' });
  });

  it('refuse an expression whose sampled smallest gap is under the minimum', () => {
    expect(cadenceProblem(cron('* * * * *'), 720, on)).toMatch(/ACC_SCHEDULE_MIN_INTERVAL_MINUTES/);
    expect(cadenceProblem(cron('0,3 9 * * *'), 720, on)).toMatch(/every 3 minute/);
    expect(cadenceProblem(cron('*/10 * * * *'), 720, { ...on, min: 15 })).toMatch(/15 minutes/);
    expect(cronGapMinutes('0 9 * * *', 'UTC', 48)).toBe(24 * 60);
  });

  it('fall due at the expected instants, in the schedule zone', () => {
    const after = new Date('2026-01-30T12:00:00Z');
    const table: [string, string, string][] = [
      ['*/15 * * * *', 'UTC', '2026-01-30T12:15:00.000Z'],
      ['0 9 * * 1-5', 'UTC', '2026-02-02T09:00:00.000Z'],
      ['0 0 L * *', 'UTC', '2026-01-31T00:00:00.000Z'],
      ['30 8 * * *', 'Europe/Berlin', '2026-01-31T07:30:00.000Z'],
      // Day of month and day of week match on either: the 1st, or any Monday.
      ['0 6 1 * 1', 'UTC', '2026-02-01T06:00:00.000Z'],
    ];
    for (const [expr, zone, want] of table) expect(iso(nextDue({ kind: 'cron', expr }, after, zone)), expr).toBe(want);
    expect(cronNextRuns('0 6 1 * 1', after, 'UTC', 3).map(iso)).toEqual(['2026-02-01T06:00:00.000Z', '2026-02-02T06:00:00.000Z', '2026-02-09T06:00:00.000Z']);
  });

  it('count missed slots and stop counting at the cap after a long stop', () => {
    const c = { kind: 'cron', expr: '*/10 * * * *' } as const;
    const anchor = new Date('2026-01-30T12:00:00Z');
    expect(dueSlots(c, anchor, new Date('2026-01-30T12:09:59Z'), 'UTC')).toBeNull();
    expect(dueSlots(c, anchor, new Date('2026-01-30T12:35:00Z'), 'UTC')).toEqual({ count: 3, latest: new Date('2026-01-30T12:30:00Z') });
    const stopped = dueSlots(c, anchor, new Date('2026-01-30T15:05:00Z'), 'UTC', 4);
    expect(stopped).toEqual({ count: 4, latest: new Date('2026-01-30T15:00:00Z') });
  });

  it('find the latest slot at or before a time', () => {
    expect(iso(cronLatest('0 9 * * *', new Date('2026-01-30T09:00:00Z'), 'UTC'))).toBe('2026-01-30T09:00:00.000Z');
    expect(iso(cronLatest('0 9 * * *', new Date('2026-01-30T08:59:59.500Z'), 'UTC'))).toBe('2026-01-29T09:00:00.000Z');
  });
});

describe('cron daylight saving in Europe/Berlin', () => {
  const c = { kind: 'cron', expr: '30 2 * * *' } as const;
  it('moves the missing spring hour to the next valid time and fires once in the repeated autumn hour', () => {
    expect(cronNextRuns(c.expr, new Date('2026-03-28T12:00:00Z'), 'Europe/Berlin', 2).map(iso)).toEqual(['2026-03-29T01:30:00.000Z', '2026-03-30T00:30:00.000Z']);
    expect(cronNextRuns(c.expr, new Date('2026-10-24T12:00:00Z'), 'Europe/Berlin', 2).map(iso)).toEqual(['2026-10-25T00:30:00.000Z', '2026-10-26T01:30:00.000Z']);
  });
});

describe('cron save rules', () => {
  const base = { workflowTriggersV2: true, workflowCron: true, scheduleMinIntervalMinutes: 5, scheduleCronSample: 48, scheduleMaxIntervalHours: 720 } as unknown as Config;
  it('needs a daily spend limit only when runs come under an hour apart', () => {
    expect(cadenceRefusal(cron('*/15 * * * *'), 'UTC', { ...base, scheduleBudgetUsdPerDay: 0 })).toMatch(/needs a daily spend limit/);
    expect(cadenceRefusal(cron('*/15 * * * *'), 'UTC', { ...base, scheduleBudgetUsdPerDay: 0 })).not.toMatch(/ACC_/);
    expect(cadenceRefusal(cron('*/15 * * * *'), 'UTC', { ...base, scheduleBudgetUsdPerDay: 2 })).toBeNull();
    expect(cadenceRefusal(cron('0 * * * *'), 'UTC', { ...base, scheduleBudgetUsdPerDay: 0 })).toBeNull();
  });

  it('are stopped by their own kill switch and the master switch, and need no project opt-in', () => {
    expect(cadenceGate(cron('0 9 * * *') as never, base, undefined)).toBeNull();
    expect(cadenceGate(cron('0 9 * * *') as never, { ...base, workflowCron: false }, undefined)).toMatch(/ACC_WORKFLOW_CRON=0/);
    expect(cadenceGate(cron('0 9 * * *') as never, { ...base, workflowTriggersV2: false }, undefined)).toMatch(/ACC_WORKFLOW_TRIGGERS_V2=0/);
    expect(cadenceGate({ kind: 'daily', at: '09:00' }, { ...base, workflowTriggersV2: false }, undefined)).toBeNull();
  });
});
