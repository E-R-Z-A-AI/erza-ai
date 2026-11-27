import { isActiveSession, type HomeResponse, type SchedulesResponse } from '../../../../contracts/api.ts';

const KEY = 'acc-notify';

const app = () => (window as { erzaDesktop?: { show(): Promise<void> } }).erzaDesktop;
const inApp = () => app() !== undefined;

// The installed app has no address bar to grant a permission from, so it notifies until the person says stop.
export const notifyEnabled = (): boolean => {
  try {
    const saved = localStorage.getItem(KEY);
    return (saved === 'on' || (saved === null && inApp())) && typeof Notification !== 'undefined' && Notification.permission === 'granted';
  } catch { return false; }
};

// A hidden tab, a window in the tray, or one behind another program.
export const away = (): boolean => document.hidden || !document.hasFocus();

export function raiseApp(): void {
  void app()?.show().catch(() => undefined);
  window.focus();
}

export async function setNotify(on: boolean): Promise<boolean> {
  if (on && (typeof Notification === 'undefined' || (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted'))) return false;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* not kept */ }
  window.dispatchEvent(new Event(KEY));
  return on;
}

export const NOTIFY_EVENT = KEY;

// off: schedules ERZA turned off itself; one created off or paused by the person has no disabledReason.
export interface Snapshot { sessions: Map<string, { active: boolean }>; runs: Set<string>; off: Set<string> }
export interface Alert { tag: string; title: string; body: string; open: { view: 'sessions'; projectId: string; sessionId: string } | { view: 'schedules' } }

export function snapshot(home: HomeResponse, schedules: SchedulesResponse): Snapshot {
  return {
    sessions: new Map([...home.sessions.active, ...home.sessions.recent].map((s) => [s.id, { active: isActiveSession(s.status) }])),
    runs: new Set(schedules.schedules.flatMap((s) => s.runs.map((r) => `${r.scheduleId}:${r.startedAt}`))),
    off: new Set(schedules.schedules.filter((s) => s.disabledReason).map((s) => s.id)),
  };
}

export function alerts(prev: Snapshot, home: HomeResponse, schedules: SchedulesResponse): Alert[] {
  const out: Alert[] = [];
  const scheduled = new Set(schedules.schedules.flatMap((s) => s.runs.flatMap((r) => (r.sessionId ? [r.sessionId] : []))));
  for (const s of [...home.sessions.active, ...home.sessions.recent]) {
    const before = prev.sessions.get(s.id);
    const open = { view: 'sessions', projectId: s.projectId, sessionId: s.id } as const;
    if (before?.active && !isActiveSession(s.status) && !scheduled.has(s.id)) {
      out.push({ tag: `done:${s.id}:${s.status}`, title: s.status === 'completed' ? 'Chat finished' : s.status === 'failed' ? 'Chat failed' : s.status === 'limited' ? 'Chat stopped at its limit' : `Chat ${s.status}`, body: s.title, open });
    }
  }
  for (const sch of schedules.schedules) {
    for (const r of sch.runs) {
      if (prev.runs.has(`${r.scheduleId}:${r.startedAt}`) || (r.outcome !== 'passed' && r.outcome !== 'failed')) continue;
      out.push({ tag: `run:${r.scheduleId}:${r.startedAt}`, title: r.outcome === 'passed' ? 'Scheduled run finished: a draft is ready' : 'Scheduled run failed', body: `${sch.title}. ${r.summary}`, open: { view: 'schedules' } });
    }
    if (sch.disabledReason && !prev.off.has(sch.id)) out.push({ tag: `off:${sch.id}:${sch.consecutiveFailures}`, title: 'Schedule switched off', body: `${sch.title}. ${sch.disabledReason}`, open: { view: 'schedules' } });
  }
  return out;
}
