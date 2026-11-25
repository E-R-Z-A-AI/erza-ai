import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { settings } from '../../shared/settings.ts';

const gap = () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY;

// New output scrolls into view only while the reader is already at the end; otherwise they get a way back.
export function useFollowLatest(content: unknown, ready: boolean) {
  const following = useRef(true);
  const [away, setAway] = useState(false);
  useEffect(() => {
    // Only a move up leaves the end: content growing between a pin and its scroll event is not the reader leaving.
    let lastY = window.scrollY;
    const measure = () => {
      if (gap() <= settings.followSlackPx) following.current = true;
      else if (window.scrollY < lastY) following.current = false;
      lastY = window.scrollY;
      setAway(!following.current);
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    // Late layout (fonts, panels loading) grows the page without a scroll event; a follower stays pinned.
    const grew = new ResizeObserver(() => { if (following.current) window.scrollTo({ top: document.documentElement.scrollHeight }); });
    grew.observe(document.body);
    return () => { window.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); grew.disconnect(); };
  }, []);
  useLayoutEffect(() => {
    if (ready && following.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [content, ready]);
  const jump = useCallback(() => {
    following.current = true;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  return { away: ready && away, jump };
}
