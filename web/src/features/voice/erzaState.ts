import { useEffect, useSyncExternalStore } from 'react';

export type ErzaState = 'idle' | 'listening' | 'thinking' | 'speaking';
type Flag = Exclude<ErzaState, 'idle'>;

const counts: Record<Flag, number> = { listening: 0, thinking: 0, speaking: 0 };
const watchers = new Set<() => void>();
let state: ErzaState = 'idle';

// Listening wins over speaking (a press cuts the speech off), and both over thinking.
const derive = (): ErzaState => (counts.listening ? 'listening' : counts.speaking ? 'speaking' : counts.thinking ? 'thinking' : 'idle');

// Read by the portrait every frame, so it is a plain field: how strongly the voice is moving right now, 0..1.
export const erzaPulse = { level: 0 };

function refresh(): void {
  const next = derive();
  if (next === state) return;
  state = next;
  watchers.forEach((w) => w());
}

export function holdErza(flag: Flag): () => void {
  counts[flag]++;
  refresh();
  let done = false;
  return () => { if (!done) { done = true; counts[flag]--; refresh(); } };
}

export const erzaState = (): ErzaState => state;
const subscribe = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
export const useErzaState = (): ErzaState => useSyncExternalStore(subscribe, erzaState);

export function useErzaHold(flag: Flag, on: boolean): void {
  useEffect(() => (on ? holdErza(flag) : undefined), [flag, on]);
}
