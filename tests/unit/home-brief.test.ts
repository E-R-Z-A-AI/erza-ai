import { describe, expect, it } from 'vitest';
import type { HomeResponse, SchedulesResponse } from '../../contracts/api.ts';
import { buildBrief } from '../../web/src/features/home/brief.ts';

const home = { sessions: { active: [], recent: [] }, usage: { byProject: [], byDay: [] }, remote: { hosts: [], full: false } } as unknown as HomeResponse;
const list = (enabled: boolean[]) => ({ schedules: enabled.map((on, i) => ({ id: `s${i}`, enabled: on })) }) as unknown as SchedulesResponse;

describe('the Home brief on schedules', () => {
  it('calls a schedule that is off "not turned on", never "paused"', () => {
    const fact = buildBrief(home, list([false, true]), []).find((f) => f.id === 'schedules')!;
    expect(fact.pill).toBe('1 schedule not turned on');
    expect(fact.text).toBe('1 of 2 schedules are turned on.');
    expect(JSON.stringify(fact)).not.toMatch(/paused/);
  });

  it('counts the ones on when all are on', () => {
    expect(buildBrief(home, list([true, true]), []).find((f) => f.id === 'schedules')!.pill).toBe('2 schedules on');
  });
});
