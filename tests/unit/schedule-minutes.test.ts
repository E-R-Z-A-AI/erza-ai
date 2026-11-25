import { describe, expect, it } from 'vitest';
import { cadenceProblem, cleanCadence, dueSlots, nextDue } from '../../server/src/features/schedules/cadence.ts';
import { scheduleFields } from '../../server/src/features/schedules/input.ts';
import type { Config } from '../../server/src/shared/config.ts';

const minutes = (every: unknown) => ({ kind: 'minutes', every });

describe('minute schedules', () => {
  it('accept whole minutes from the minimum up to 59', () => {
    expect(cadenceProblem(minutes(5), 720, { min: 5, sample: 48, zone: 'UTC' })).toBeNull();
    expect(cadenceProblem(minutes(59), 720, { min: 5, sample: 48, zone: 'UTC' })).toBeNull();
    for (const every of [4, 60, 7.5, '10']) expect(cadenceProblem(minutes(every), 720, { min: 5, sample: 48, zone: 'UTC' })).toMatch(/ACC_SCHEDULE_MIN_INTERVAL_MINUTES/);
    expect(cleanCadence({ kind: 'minutes', every: 10, extra: 1 } as never)).toEqual({ kind: 'minutes', every: 10 });
  });

  it('fall due every so many minutes from the anchor, and count missed slots in closed form', () => {
    const anchor = new Date('2026-11-21T10:00:00Z');
    expect(nextDue({ kind: 'minutes', every: 15 }, anchor).toISOString()).toBe('2026-11-21T10:15:00.000Z');
    expect(dueSlots({ kind: 'minutes', every: 15 }, anchor, new Date('2026-11-21T10:14:59Z'))).toBeNull();
    expect(dueSlots({ kind: 'minutes', every: 15 }, anchor, new Date('2026-11-21T13:07:00Z'))).toEqual({ count: 12, latest: new Date('2026-11-21T13:00:00Z') });
  });

  it('cannot be saved without a daily spend limit', () => {
    const base = { workflowTriggersV2: true, workflowMinuteSchedules: true, scheduleMinIntervalMinutes: 5, scheduleMaxIntervalHours: 720, scheduleTitleChars: 100, scheduleEventDebounceMaxMs: 1_000, promptLimitChars: 1_000 };
    const env = { registry: { get: () => ({ id: 'p', path: '.', enabledMcp: [], triggers: { minuteSchedules: true } }) } } as never;
    const body = { projectId: 'p', title: 'Poll', job: 'workflow', workflowId: 'w1', cadence: minutes(10), timeZone: 'UTC' };
    expect(() => scheduleFields(body, { ...base, scheduleBudgetUsdPerDay: 0 } as unknown as Config, env)).toThrow(/daily spend limit for scheduled runs\. Set one above \$0 in Settings/);
    expect(scheduleFields(body, { ...base, scheduleBudgetUsdPerDay: 2 } as unknown as Config, env).cadence).toEqual({ kind: 'minutes', every: 10 });
    expect(() => scheduleFields(body, { ...base, workflowTriggersV2: false, scheduleBudgetUsdPerDay: 2 } as unknown as Config, env)).toThrow(/ACC_WORKFLOW_TRIGGERS_V2/);
    expect(() => scheduleFields(body, { ...base, workflowMinuteSchedules: false, scheduleBudgetUsdPerDay: 2 } as unknown as Config, env)).toThrow(/ACC_WORKFLOW_MINUTE_SCHEDULES=0/);
    const notOptedIn = { registry: { get: () => ({ id: 'p', path: '.', enabledMcp: [] }) } } as never;
    expect(() => scheduleFields(body, { ...base, scheduleBudgetUsdPerDay: 2 } as unknown as Config, notOptedIn)).toThrow(/Project settings/);
  });
});
