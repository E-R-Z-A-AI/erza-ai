import { useState } from 'react';

const kept = new Map<string, unknown>();

// useState whose value outlives the screen for this page load, so a search or filter is still set on coming back.
export function useKept<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  return [value, (next: T) => { kept.set(key, next); setValue(next); }];
}

// Sets what a screen's kept value will be the next time it opens, so another screen can open it already filtered.
export function keep<T>(key: string, value: T): void { kept.set(key, value); }
