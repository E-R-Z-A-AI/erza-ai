import type { ScheduleView } from '../../../../contracts/api.ts';
import { nextDue } from './cadence.ts';
import type { Scheduler } from './runner.ts';
import type { StoredSchedule } from './store.ts';

export function scheduleView(scheduler: Scheduler, s: StoredSchedule): ScheduleView {
  const { lastDueAt, active: _active, retry, ...rest } = s;
  return { ...rest, nextDue: s.enabled ? retry?.at ?? (s.event ? null : nextDue(s.cadence, new Date(lastDueAt ?? s.createdAt), s.timeZone).toISOString()) : null, running: scheduler.running(s) };
}

export const scheduleViews = (scheduler: Scheduler): ScheduleView[] => scheduler.store.list().map((s) => scheduleView(scheduler, s));
