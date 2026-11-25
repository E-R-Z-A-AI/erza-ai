import { useEffect, useLayoutEffect, useRef } from 'react';
import { settings } from '../shared/settings.ts';

const positions = new Map<string, number>();

// Each screen comes back where it was left. Its data may still be arriving, so the position is applied once the page
// is tall enough, and given up if the person scrolls first or the content never grows that far.
export function useScrollMemory(key: string, enabled: boolean): void {
  const current = useRef(key);

  useEffect(() => {
    let frame = 0;
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => positions.set(current.current, window.scrollY)); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll); };
  }, []);

  useLayoutEffect(() => {
    current.current = key;
    if (!enabled) return;
    const target = positions.get(key) ?? 0;
    window.scrollTo(0, 0);
    if (!target) return;
    const until = performance.now() + settings.scrollRestoreMs;
    let frame = 0;
    const stop = () => { cancelAnimationFrame(frame); for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.removeEventListener(e, stop); };
    const step = () => {
      if (document.documentElement.scrollHeight - window.innerHeight >= target) { window.scrollTo(0, target); stop(); return; }
      if (performance.now() < until) frame = requestAnimationFrame(step); else stop();
    };
    for (const e of ['wheel', 'touchstart', 'keydown'] as const) window.addEventListener(e, stop, { passive: true });
    frame = requestAnimationFrame(step);
    return stop;
  }, [key, enabled]);
}
