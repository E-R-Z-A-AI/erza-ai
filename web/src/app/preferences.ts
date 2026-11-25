import { useEffect, useState } from 'react';

export type Theme = 'system' | 'light' | 'dark';

// Per-viewer conveniences only; storage can be missing or blocked, and the app works the same without it.
export function readStored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
export function store(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* private mode */ } }

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readStored('acc-theme');
    return saved === 'light' || saved === 'system' ? saved : 'dark';
  });
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme; };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  return [theme, (t) => { store('acc-theme', t); setTheme(t); }];
}

const RAIL_KEY = 'acc-rail-compact';

export function useRailCompact(): [boolean, (compact: boolean) => void] {
  const [compact, setCompact] = useState(() => readStored(RAIL_KEY) === '1');
  return [compact, (on) => { store(RAIL_KEY, on ? '1' : '0'); setCompact(on); }];
}
