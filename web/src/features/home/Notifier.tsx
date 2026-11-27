import { Bell, BellOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { HomeResponse, SchedulesResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import { Button } from '../../shared/ui.tsx';
import { ApprovalNudges } from './ApprovalNudges.tsx';
import { alerts, away, NOTIFY_EVENT, notifyEnabled, raiseApp, setNotify, snapshot, type Alert, type Snapshot } from './notify.ts';

export function Notifier({ onGo, view }: { onGo: (view: string, projectId?: string | null) => void; view: string }) {
  const [on, setOn] = useState(notifyEnabled);
  const go = useRef(onGo);
  go.current = onGo;

  useEffect(() => {
    const sync = () => setOn(notifyEnabled());
    window.addEventListener(NOTIFY_EVENT, sync);
    return () => window.removeEventListener(NOTIFY_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!on) return;
    let prev: Snapshot | null = null;
    let stopped = false;
    const show = (a: Alert) => {
      const n = new Notification(a.title, { body: a.body, tag: a.tag });
      n.onclick = () => {
        raiseApp();
        n.close();
        if (a.open.view === 'sessions') { openSessionNext(a.open.projectId, a.open.sessionId); go.current('sessions', a.open.projectId); } else go.current('schedules');
      };
    };
    const poll = async () => {
      try {
        const [home, schedules] = await Promise.all([api<HomeResponse>('/api/home'), api<SchedulesResponse>('/api/schedules')]);
        if (stopped) return;
        if (prev && away()) alerts(prev, home, schedules).forEach(show);
        prev = snapshot(home, schedules);
      } catch { /* try again next time */ }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, settings.notifyPollMs);
    return () => { stopped = true; clearInterval(timer); };
  }, [on]);

  return <ApprovalNudges onGo={onGo} view={view} />;
}

export function NotifyControl({ waiting = false }: { waiting?: boolean }) {
  const [on, setOn] = useState(notifyEnabled);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const sync = () => setOn(notifyEnabled());
    window.addEventListener(NOTIFY_EVENT, sync);
    return () => window.removeEventListener(NOTIFY_EVENT, sync);
  }, []);
  if (typeof Notification === 'undefined') return null;
  const toggle = async () => { setDenied(!(await setNotify(!on)) && !on); };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button tone="quiet" icon={on ? BellOff : Bell} aria-pressed={on} onClick={() => void toggle()}>{on ? 'Stop notifying me' : 'Notify me'}</Button>
      <span role="status" className="text-meta text-muted">
        {denied ? 'Notifications are blocked for this site in the browser settings.' : !on && waiting ? 'Get told when an approval waits, even from another tab.' : on ? 'You will be told here when a chat needs you or a scheduled run ends, while this window is in the background.' : ''}
      </span>
    </div>
  );
}
