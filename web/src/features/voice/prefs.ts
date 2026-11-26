import { useSyncExternalStore } from 'react';

const SPEAK_KEY = 'acc-speak-answers';
const watchers = new Set<() => void>();

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* this visit only */ } };

let speakOn = read(SPEAK_KEY) === '1';

export function setSpeakAnswers(on: boolean): void {
  speakOn = on;
  write(SPEAK_KEY, on ? '1' : '0');
  watchers.forEach((w) => w());
}
export const speakAnswers = (): boolean => speakOn;
export const useSpeakAnswers = (): boolean => useSyncExternalStore((w) => { watchers.add(w); return () => { watchers.delete(w); }; }, speakAnswers);

// True the first time only, across visits.
export function firstTime(key: string): boolean {
  const k = `acc-told-${key}`;
  if (read(k)) return false;
  write(k, '1');
  return true;
}

const HINT_KEY = 'acc-told-speak-hint';
let hintOn = false;
const notify = () => watchers.forEach((w) => w());
const subscribe = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w); }; };

export function offerSpeakHint(): void {
  if (speakOn || hintOn || read(HINT_KEY)) return;
  hintOn = true;
  notify();
}
export function dismissSpeakHint(): void {
  hintOn = false;
  write(HINT_KEY, '1');
  notify();
}
export const useSpeakHint = (): boolean => useSyncExternalStore(subscribe, () => hintOn && !speakOn);
