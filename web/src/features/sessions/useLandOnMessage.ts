import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { LAND_EVENT, takeLanding, takeOpenSession, type Landing } from '../../shared/draft.ts';
import { settings } from '../../shared/settings.ts';
import type { ConversationEntry } from './timeline.ts';

const onLanding = (listener: (landing: Landing) => void) => {
  const handle = (e: Event) => listener((e as CustomEvent<Landing>).detail);
  window.addEventListener(LAND_EVENT, handle);
  return () => window.removeEventListener(LAND_EVENT, handle);
};

// A Sessions screen already showing the project switches to the conversation a search opened.
export function useOpenOnLanding(projectId: string, open: (sessionId: string) => void): void {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => onLanding((l) => { if (l.projectId === projectId) { takeOpenSession(projectId); latest.current(l.sessionId); } }), [projectId]);
}

// Opens a conversation at a message a search found: enough of the timeline shown, scrolled to it, ringed briefly.
export function useLandOnMessage(sessionId: string, entries: ConversationEntry[], setShown: Dispatch<SetStateAction<number>>): void {
  const [target, setTarget] = useState<number | null>(null);
  useEffect(() => {
    const take = () => { const seq = takeLanding(sessionId); if (seq !== null) setTarget(seq); };
    take();
    return onLanding((l) => { if (l.sessionId === sessionId) take(); });
  }, [sessionId]);

  useEffect(() => {
    if (target === null || !entries.length) return;
    const at = entries.findIndex((x) => (x.type === 'event' ? x.event.seq === target : x.type === 'work' && x.steps.some((s) => s.key === `e${target}`)));
    if (at === -1) { setTarget(null); return; }
    setShown((n) => Math.max(n, entries.length - at));
    const until = Date.now() + settings.scrollRestoreMs;
    let frame = requestAnimationFrame(function seek() {
      const el = document.querySelector<HTMLElement>(`[data-seq="${target}"], [data-notes~="e${target}"]`);
      if (!el) { if (Date.now() < until) frame = requestAnimationFrame(seek); return; }
      el.scrollIntoView({ block: 'center' });
      // Told at once, so following the latest output lets go before late layout pins the view to the end again.
      window.dispatchEvent(new Event('scroll'));
      el.setAttribute('data-landed', '');
      setTimeout(() => el.removeAttribute('data-landed'), settings.landedMs);
      setTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, entries, setShown]);
}
