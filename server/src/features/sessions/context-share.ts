import type { SessionEvent } from '../../../../contracts/api.ts';

// The latest measured window: only a turn's result reports it, so a reading mid-turn borrows the last one.
export function windowOf(events: SessionEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'result' && e.context) return e.context.window;
    if (e.kind === 'context') return e.window;
  }
  return null;
}

export function shareOf(events: SessionEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'result' && e.context) return e.context.used / e.context.window;
    if (e.kind === 'context') return e.used / e.window;
  }
  return null;
}

// A reading mid-turn worth keeping: the window is known and the share moved by a whole point, so a turn adds a few events, not one per message.
export function progressReading(events: SessionEvent[], used: number): { used: number; window: number } | null {
  const window = windowOf(events);
  if (!window) return null;
  const last = shareOf(events);
  if (last !== null && Math.floor((used / window) * 100) === Math.floor(last * 100)) return null;
  return { used, window };
}
