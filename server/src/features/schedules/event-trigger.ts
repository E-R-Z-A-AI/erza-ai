import { APP_EVENT_NAMES, CARD_STATUSES, type Schedule, type ScheduleEventTrigger } from '../../../../contracts/api.ts';
import type { AppEvent } from '../events/index.ts';

export function eventProblem(e: unknown, maxDebounceMs: number): string | null {
  if (!e || typeof e !== 'object') return `event must be { name, debounceMs? } with a name of: ${APP_EVENT_NAMES.join(', ')}.`;
  const v = e as Record<string, unknown>;
  if (!APP_EVENT_NAMES.includes(v.name as never)) return `An event is one of: ${APP_EVENT_NAMES.join(', ')}.`;
  if (v.status !== undefined && (v.name !== 'board-card-changed' || !CARD_STATUSES.includes(v.status as never))) return `status is for board-card-changed only, one of: ${CARD_STATUSES.join(', ')}.`;
  if (v.debounceMs === undefined) return null;
  return Number.isInteger(v.debounceMs) && (v.debounceMs as number) >= 0 && (v.debounceMs as number) <= maxDebounceMs ? null : `debounceMs must be a whole number from 0 to ${maxDebounceMs}.`;
}

export const cleanEvent = (e: ScheduleEventTrigger): ScheduleEventTrigger => ({ name: e.name, ...(e.debounceMs !== undefined ? { debounceMs: e.debounceMs } : {}), ...(e.status !== undefined ? { status: e.status } : {}) });

// A schedule hears its own project's events only, and never an event its own run caused.
// A card change starts a run only when the person made it: the app, ERZA or an agent moving a card never does.
export function hears(s: Pick<Schedule, 'id' | 'event' | 'projectId'>, e: AppEvent): boolean {
  if (s.event?.name !== e.name) return false;
  if ('scheduleId' in e && e.scheduleId === s.id) return false;
  if (e.name === 'session-settled' && e.unattended) return false;
  if (e.name === 'board-card-changed' && (e.by !== 'person' || !e.entered || (s.event.status !== undefined && e.status !== s.event.status))) return false;
  return e.projectId === undefined || e.projectId === s.projectId;
}

export class EventDebounce {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly defaultMs: number;
  constructor(defaultMs: number) { this.defaultMs = defaultMs; }

  hit(s: Pick<Schedule, 'id' | 'event'>, fire: () => void): void {
    clearTimeout(this.timers.get(s.id));
    const timer = setTimeout(() => { this.timers.delete(s.id); fire(); }, s.event?.debounceMs ?? this.defaultMs);
    timer.unref();
    this.timers.set(s.id, timer);
  }

  clear(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
