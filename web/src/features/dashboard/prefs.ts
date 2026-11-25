import { useState } from 'react';

// A choice remembered in this browser; storage can be blocked, and then the choice lasts for the visit only.
export function useRemembered<T extends string>(key: string, initial: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try { const saved = localStorage.getItem(key); return saved && (allowed as readonly string[]).includes(saved) ? saved as T : initial; } catch { return initial; }
  });
  return [value, (v: T) => { setValue(v); try { localStorage.setItem(key, v); } catch { /* not kept */ } }];
}
