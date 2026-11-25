import { useEffect, useState } from 'react';
import { settings } from '../../shared/settings.ts';

const QUERY = `(min-width: ${settings.sessionDockFromPx}px)`;
const KEY = 'acc-session-details';

export const isDocked = (): boolean => window.matchMedia(QUERY).matches;
export const readDock = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const storeDock = (open: boolean): void => { try { localStorage.setItem(KEY, open ? '1' : '0'); } catch { /* private mode */ } };

export function useDocked(): boolean {
  const [docked, setDocked] = useState(isDocked);
  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const on = () => setDocked(media.matches);
    media.addEventListener('change', on);
    return () => media.removeEventListener('change', on);
  }, []);
  return docked;
}
