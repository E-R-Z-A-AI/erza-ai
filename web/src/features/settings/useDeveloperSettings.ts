import { useSyncExternalStore } from 'react';
import { setShowDeveloperSettings, showsDeveloperSettings } from '../../shared/settings.ts';

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const set = (on: boolean) => { setShowDeveloperSettings(on); listeners.forEach((l) => l()); };

export function useDeveloperSettings(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, showsDeveloperSettings), set];
}
