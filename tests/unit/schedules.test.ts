import { afterAll, describe, expect, it } from 'vitest';
import { cadenceProblem, cleanCadence, dueSlots, nextDue } from '../../server/src/features/schedules/cadence.ts';
import { unattendedDefault, unattendedModes } from '../../server/src/features/schedules/modes.ts';
import type { ProviderDescriptor, ScheduleCadence } from '../../contracts/api.ts';

// Daily slots are local wall-clock time; a zone with DST makes the gap and the repeated hour real in this process.
const previousTz = process.env.TZ;
process.env.TZ = 'Europe/Berlin';
afterAll(() => { if (previousTz === undefined) delete process.env.TZ; else process.env.TZ = previousTz; });

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0);
const MAX = 720;
const HOUR = 3_600_000;

const GAPS = { min: 5, sample: 48, zone: 'UTC' };

describe('cadence validation', () => {
  it('accepts a daily time, weekdays and a whole-hour interval', () => {
    expect(cadenceProblem({ kind: 'daily', at: '00:00' }, MAX, GAPS)).toBeNull();
    expect(cadenceProblem({ kind: 'daily', at: '23:59', days: [0, 6] }, MAX, GAPS)).toBeNull();
    expect(cadenceProblem({ kind: 'interval', hours: 1 }, MAX, GAPS)).toBeNull();
    expect(cadenceProblem({ kind: 'interval', hours: MAX }, MAX, GAPS)).toBeNull();
  });

  it.each([
    [null, /cadence must be/],
    [{ kind: 'weekly' }, /kind must be daily, monthly, interval/],
    [{ kind: 'daily', at: '24:00' }, /HH:MM/],
    [{ kind: 'daily', at: '7:30' }, /HH:MM/],
    [{ kind: 'daily', at: '12:60' }, /HH:MM/],
    [{ kind: 'daily', at: 900 }, /HH:MM/],
    [{ kind: 'daily', at: '09:00', days: [] }, /non-empty list of distinct weekdays/],
    [{ kind: 'daily', at: '09:00', days: [1, 1] }, /distinct weekdays/],
    [{ kind: 'daily', at: '09:00', days: [7] }, /distinct weekdays/],
    [{ kind: 'daily', at: '09:00', days: [1.5] }, /distinct weekdays/],
    [{ kind: 'interval', hours: 0 }, /from 1 to 720/],
    [{ kind: 'interval', hours: MAX + 1 }, /from 1 to 720/],
    [{ kind: 'interval', hours: 1.5 }, /from 1 to 720/],
    [{ kind: 'interval', hours: '2' }, /from 1 to 720/],
  ])('refuses %j', (cadence, problem) => {
    expect(cadenceProblem(cadence, MAX, GAPS)).toMatch(problem);
  });

  it('keeps only the known fields and sorts the weekdays', () => {
    expect(cleanCadence({ kind: 'daily', at: '09:00', days: [5, 1, 3], extra: 1 } as never)).toEqual({ kind: 'daily', at: '09:00', days: [1, 3, 5] });
    expect(cleanCadence({ kind: 'interval', hours: 3, at: '09:00' } as never)).toEqual({ kind: 'interval', hours: 3 });
  });
});

describe('due slots', () => {
  it('finds the next daily slot strictly after a time, the same day or the next', () => {
    const daily = { kind: 'daily', at: '09:00' } as const;
    expect(nextDue(daily, local(2026, 11, 9, 8, 0))).toEqual(local(2026, 11, 9, 9, 0));
    expect(nextDue(daily, local(2026, 11, 9, 9, 0))).toEqual(local(2026, 11, 10, 9, 0));
  });

  it('crosses midnight, the month end and the year end', () => {
    const late = { kind: 'daily', at: '23:30' } as const;
    expect(nextDue(late, local(2026, 12, 31, 23, 45))).toEqual(local(2027, 1, 1, 23, 30));
    const early = { kind: 'daily', at: '00:15' } as const;
    expect(nextDue(early, local(2026, 11, 30, 23, 0))).toEqual(local(2026, 12, 1, 0, 15));
    expect(dueSlots(early, local(2026, 11, 30, 23, 0), local(2026, 12, 1, 0, 20))).toEqual({ count: 1, latest: local(2026, 12, 1, 0, 15) });
  });

  it('keeps to the chosen weekdays', () => {
    const friday = local(2026, 11, 13, 10, 0);
    expect(friday.getDay()).toBe(5);
    const weekdays: ScheduleCadence = { kind: 'daily', at: '09:00', days: [1, 3, 5] };
    const next = nextDue(weekdays, friday);
    expect(next).toEqual(local(2026, 11, 16, 9, 0));
    expect(next.getDay()).toBe(1);
    // Mon, Wed, Fri, Mon of two weeks, counted from the Friday slot just passed.
    expect(dueSlots(weekdays, friday, local(2026, 11, 23, 9, 30))).toEqual({ count: 4, latest: local(2026, 11, 23, 9, 0) });
    expect(nextDue({ kind: 'daily', at: '09:00', days: [5] }, local(2026, 11, 13, 9, 0))).toEqual(local(2026, 11, 20, 9, 0));
  });

  it('counts interval slots on the grid of the anchor', () => {
    const anchor = new Date('2026-11-09T07:13:00.000Z');
    const every2 = { kind: 'interval', hours: 2 } as const;
    expect(nextDue(every2, anchor)).toEqual(new Date(anchor.getTime() + 2 * HOUR));
    expect(dueSlots(every2, anchor, new Date(anchor.getTime() + 2 * HOUR - 1))).toBeNull();
    expect(dueSlots(every2, anchor, new Date(anchor.getTime() + 7.5 * HOUR))).toEqual({ count: 3, latest: new Date(anchor.getTime() + 6 * HOUR) });
  });

  it('counts daily slots over several days', () => {
    const daily = { kind: 'daily', at: '09:00' } as const;
    expect(dueSlots(daily, local(2026, 11, 9, 8, 0), local(2026, 11, 9, 8, 59))).toBeNull();
    expect(dueSlots(daily, local(2026, 11, 9, 8, 0), local(2026, 11, 11, 12, 0))).toEqual({ count: 3, latest: local(2026, 11, 11, 9, 0) });
  });

  it('runs once on the day the clocks skip the slot, and once on the day they repeat it', () => {
    expect(process.env.TZ).toBe('Europe/Berlin');
    const gap = { kind: 'daily', at: '02:30' } as const;
    // 2026-03-29 02:00 jumps to 03:00 in Berlin: 02:30 does not exist that day.
    const skipped = nextDue(gap, local(2026, 3, 28, 3, 0));
    expect(skipped.getDate()).toBe(29);
    expect(skipped.toISOString()).toBe('2026-03-29T01:30:00.000Z');
    expect(nextDue(gap, skipped)).toEqual(local(2026, 3, 30, 2, 30));
    expect(dueSlots(gap, local(2026, 3, 28, 3, 0), local(2026, 3, 31, 3, 0))?.count).toBe(3);

    // 2026-10-25 03:00 falls back to 02:00: 02:30 happens twice, the run once.
    const repeated = dueSlots(gap, local(2026, 10, 24, 3, 0), local(2026, 10, 26, 3, 0));
    expect(repeated?.count).toBe(2);
    expect(repeated?.latest).toEqual(local(2026, 10, 26, 2, 30));
  });
});

describe('monthly cadence', () => {
  const monthly = (day: number): ScheduleCadence => ({ kind: 'monthly', at: '09:00', day });

  it('accepts a day of the month 1 to 31 with a time, and nothing else', () => {
    expect(cadenceProblem(monthly(1), 168, GAPS)).toBeNull();
    expect(cadenceProblem(monthly(31), 168, GAPS)).toBeNull();
    for (const day of [0, 32, 1.5]) expect(cadenceProblem(monthly(day), 168, GAPS)).toMatch(/day of the month/);
    expect(cadenceProblem({ kind: 'monthly', at: '9am', day: 1 }, 168, GAPS)).toMatch(/HH:MM/);
    expect(cleanCadence({ ...monthly(5), days: [1] } as ScheduleCadence)).toEqual(monthly(5));
  });

  it('runs on that day each month, on the last day of a shorter month, and counts missed months', () => {
    expect(nextDue(monthly(15), local(2026, 11, 9, 8, 0))).toEqual(local(2026, 11, 15, 9, 0));
    expect(nextDue(monthly(15), local(2026, 11, 15, 9, 0))).toEqual(local(2026, 12, 15, 9, 0));
    expect(nextDue(monthly(31), local(2027, 2, 1))).toEqual(local(2027, 2, 28, 9, 0));
    expect(nextDue(monthly(31), local(2028, 2, 1))).toEqual(local(2028, 2, 29, 9, 0));
    expect(nextDue(monthly(31), local(2027, 2, 28, 9, 0))).toEqual(local(2027, 3, 31, 9, 0));
    expect(dueSlots(monthly(1), local(2026, 10, 15), local(2027, 1, 2))).toEqual({ count: 3, latest: local(2027, 1, 1, 9, 0) });
  });
});

describe('unattended modes', () => {
  const descriptor = (values: string[]) => ({ modes: values.map((value) => ({ value, label: value, note: '' })) }) as unknown as ProviderDescriptor;

  it('offers only the modes that change nothing, most restrictive first', () => {
    expect(unattendedModes(descriptor(['default', 'read-only', 'acceptEdits', 'plan'])).map((m) => m.value)).toEqual(['plan', 'read-only']);
    expect(unattendedDefault(descriptor(['default', 'read-only']))).toBe('read-only');
    expect(unattendedDefault(descriptor(['default', 'bypassPermissions']))).toBeNull();
  });

  it('adds the writing modes after the read-only ones when the executor takes the runtime, never a dangerous one', () => {
    const d = { modes: [{ value: 'default', label: '', note: '' }, { value: 'plan', label: '', note: '' }, { value: 'bypassPermissions', label: '', note: '', dangerous: true }] } as unknown as ProviderDescriptor;
    expect(unattendedModes(d, true).map((m) => m.value)).toEqual(['plan', 'default']);
    expect(unattendedDefault(d)).toBe('plan');
  });
});
