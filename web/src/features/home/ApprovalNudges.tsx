import { useCallback, useEffect, useRef } from 'react';
import { settings } from '../../shared/settings.ts';
import { dismissToast, hasToast, toast } from '../../shared/toast.tsx';
import { openItem, useInbox } from '../inbox/index.ts';
import { approvalToast, newNudgeState, nudges, timeLeft, waitingOf, type Waiting } from './nudge.ts';
import { away, notifyEnabled, raiseApp } from './notify.ts';

const APPROVALS = 'approvals';
// These screens show every waiting approval as a card with its own countdown.
const SHOWS_CARDS = new Set(['home', 'inbox']);

export function ApprovalNudges({ onGo, view }: { onGo: (view: string, projectId?: string | null) => void; view: string }) {
  const { items } = useInbox();
  const state = useRef(newNudgeState());
  const latest = useRef(items);
  latest.current = items;
  const go = useRef(onGo);
  go.current = onGo;
  const here = useRef(view);
  here.current = view;
  const said = useRef('');

  const check = useCallback(() => {
    const notify = (w: Waiting, title: string, detail: string) => {
      if (!away() || !notifyEnabled()) return;
      const n = new Notification(title, { body: detail, tag: `${w.id}:${title}` });
      n.onclick = () => { raiseApp(); n.close(); openItem(w.item, go.current); };
    };
    const now = Date.now();
    const waiting = waitingOf(latest.current);
    const { opened, remind } = nudges(waiting, state.current, now, settings.approvalRemindBeforeMs);
    for (const w of opened) notify(w, 'Waiting for your approval', w.title);
    for (const w of remind) notify(w, 'Approval closing soon', `${w.title}: denied in ${timeLeft(w.dueAt! - now)} unless you answer.`);
    if (SHOWS_CARDS.has(here.current)) {
      dismissToast(APPROVALS);
      return;
    }
    const say = approvalToast(waiting, remind, now);
    if (!say) { dismissToast(APPROVALS); return; }
    // A shown tally follows answers given elsewhere; a dismissed one comes back only for something new.
    const fresh = opened.length > 0 || remind.length > 0;
    const ids = waiting.map((w) => w.id).join(' ');
    if (!fresh && (!hasToast(APPROVALS) || said.current === ids)) return;
    said.current = ids;
    const one = say.one;
    toast({ key: APPROVALS, tone: 'neutral', title: say.title, detail: say.detail, ms: settings.approvalToastMs, go: { label: 'Open', run: () => (one ? openItem(one.item, go.current) : go.current('inbox')) } });
  }, []);

  useEffect(check, [check, items, view]);
  useEffect(() => {
    const timer = setInterval(check, settings.approvalNudgeTickMs);
    return () => clearInterval(timer);
  }, [check]);

  return null;
}
