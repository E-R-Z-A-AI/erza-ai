import { useCallback, useState } from 'react';
import { settings } from '../../../shared/settings.ts';
import { remember } from './catalog.ts';

const KEY = 'acc-workflow-recent-steps';

const read = (): string[] => {
  try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []; } catch { return []; }
};

export function useRecent(): [string[], (key: string) => void] {
  const [keys, setKeys] = useState(read);
  const add = useCallback((key: string) => {
    const next = remember(read(), key, settings.builderRecentSteps);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
    setKeys(next);
  }, []);
  return [keys, add];
}
