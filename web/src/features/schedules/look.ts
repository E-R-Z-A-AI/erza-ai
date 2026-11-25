import { Ban, CalendarClock, CheckCircle2, Clock, Gauge, Loader2, PauseCircle, ShieldQuestion, SkipForward, XCircle } from 'lucide-react';
import type { AppEventName, ScheduleCadence, ScheduleOutcome, ScheduleView } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

export const OUTCOME: Record<ScheduleOutcome, StateLook> = {
  passed: { label: 'Draft ready', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },
  missed: { label: 'Missed', tone: 'warn', icon: Clock, hint: 'Its time passed while the app was not running' },
  'skipped-busy': { label: 'Skipped', tone: 'warn', icon: SkipForward, hint: 'The previous run was still going' },
  'skipped-off': { label: 'Skipped', tone: 'neutral', icon: SkipForward, hint: 'Its workflow is switched off' },
  'nothing-new': { label: 'Nothing new', tone: 'neutral', icon: CheckCircle2, hint: 'It ran and found nothing to tell you, so nothing was sent' },
  limited: { label: 'Stopped at its limit', tone: 'warn', icon: Gauge, hint: 'It reached its "stop after"; this does not count as a failure' },
};

export function scheduleLook(s: ScheduleView): StateLook {
  if (s.running) return { label: 'Running', tone: 'live', icon: Loader2, spin: true };
  if (s.disabledReason) return { label: 'Turned off', tone: 'bad', icon: XCircle, hint: s.disabledReason };
  if (!s.trust) return { label: 'Needs a first run', tone: 'warn', icon: ShieldQuestion, hint: NEEDS_TRUST };
  if (!s.enabled) return { label: 'Paused', tone: 'neutral', icon: PauseCircle };
  return { label: 'Scheduled', tone: 'ok', icon: CalendarClock };
}

export const NEEDS_TRUST = 'Run it once with Run now; once that run passes, it can be turned on.';

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Named only where it is not the computer's own.
export const zoneNote = (zone: string | undefined, machine: string | undefined): string => (!zone || !machine || zone === machine ? '' : ` (${zone.replace(/_/g, ' ')} time)`);

export function cadenceText(c: ScheduleCadence, zone?: string, machine?: string): string {
  if (c.kind === 'interval') return c.hours === 1 ? 'Every hour' : `Every ${c.hours} hours`;
  if (c.kind === 'minutes') return `Every ${c.every} minutes`;
  if (c.kind === 'cron') return `Cron ${c.expr}${zoneNote(zone, machine)}`;
  if (c.kind === 'monthly') return `Every month on day ${c.day} at ${c.at}${c.day > 28 ? ' (the last day in shorter months)' : ''}${zoneNote(zone, machine)}`;
  const days = !c.days || c.days.length === WEEKDAYS.length ? 'Every day' : c.days.map((d) => WEEKDAYS[d]).join(', ');
  return `${days} at ${c.at}${zoneNote(zone, machine)}`;
}

export const EVENTS: Record<AppEventName, { label: string; note: string }> = {
  'git-head-moved': { label: 'The git HEAD moves', note: 'A commit, checkout or pull in the project.' },
  'index-synced': { label: 'The knowledge index syncs', note: 'After files in the project changed and were indexed.' },
  'inbox-changed': { label: 'The Inbox changes', note: 'An item was dismissed or a scheduled run left something for you.' },
  'session-settled': { label: 'A chat finishes a turn', note: 'Scheduled runs are ignored, so it cannot trigger itself.' },
  'board-card-changed': { label: 'You add or move a card', note: 'A card you create or move to another column. Moves by the app or an agent are ignored.' },
};

export function triggerText(s: Pick<ScheduleView, 'cadence' | 'timeZone' | 'event'>, machine?: string): string {
  return s.event ? `When ${EVENTS[s.event.name].label.toLowerCase()}` : cadenceText(s.cadence, s.timeZone, machine);
}

export function span(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.round(minutes / 6) / 10;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

export const nextRunText = (s: Pick<ScheduleView, 'nextDue' | 'timeZone' | 'event'>, machine?: string): string =>
  s.event && !s.nextDue ? 'When it happens' : dueText(s.nextDue, s.timeZone, machine);

export function dueText(iso: string | null, zone?: string, machine?: string): string {
  if (!iso) return 'Not scheduled';
  const at = new Date(iso);
  if (at.getTime() <= Date.now()) return 'Due now';
  return `${at.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: zone })}${zoneNote(zone, machine)}`;
}
