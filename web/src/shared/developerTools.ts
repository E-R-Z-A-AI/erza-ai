import { useSyncExternalStore } from 'react';

// The screens for people who build software. Until the person chooses, they show once a git repository is among the projects.
const KEY = 'acc-developer-tools';
const listeners = new Set<() => void>();
const read = (): boolean | null => { try { const v = localStorage.getItem(KEY); return v === null ? null : v === '1'; } catch { return null; } };

let chosen = read();
let hasRepository = false;

export const resolveDeveloperTools = (choice: boolean | null, repository: boolean): boolean => choice ?? repository;
const now = () => resolveDeveloperTools(chosen, hasRepository);
const tell = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setDeveloperTools(on: boolean): void {
  chosen = on;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: this visit only */ }
  tell();
}

// Told by the shell when the project list changes; true when this is what turned the tools on.
export function setHasRepository(has: boolean): boolean {
  if (has === hasRepository) return false;
  const before = now();
  hasRepository = has;
  tell();
  return !before && now();
}

export const useDeveloperTools = (): boolean => useSyncExternalStore(subscribe, now, now);
