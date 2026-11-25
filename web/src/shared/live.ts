import { useEffect, useRef } from 'react';
import { LIVE_EVENT_NAMES, type LiveEvent, type LiveEventName } from '../../../contracts/live.ts';
import { settings } from './settings.ts';
import { whileVisible } from './visible.ts';

const listeners = new Set<(e: LiveEvent) => void>();
let source: EventSource | null = null;

function connect() {
  if (source || typeof EventSource === 'undefined') return;
  source = new EventSource('/api/events');
  source.onmessage = (m) => {
    let e: LiveEvent;
    try { e = JSON.parse(m.data) as LiveEvent; } catch { return; }
    if ((LIVE_EVENT_NAMES as readonly string[]).includes(e.name)) listeners.forEach((l) => l(e));
  };
}

// The first listener opens the one stream and the last closes it; EventSource reconnects by itself while it is open.
export function onLive(names: readonly LiveEventName[], fn: () => void): () => void {
  const listener = (e: LiveEvent) => { if (names.includes(e.name)) fn(); };
  listeners.add(listener);
  connect();
  return () => { listeners.delete(listener); if (!listeners.size) { source?.close(); source = null; } };
}

// Refreshes on the named events, and on a slow timer in case the stream drops.
export function useLiveRefresh(names: readonly LiveEventName[], refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const run = () => { clearTimeout(wait); wait = setTimeout(() => latest.current(), settings.liveDebounceMs); };
    const off = onLive(names, run);
    const stop = whileVisible(() => latest.current(), settings.notifyPollMs);
    return () => { off(); stop(); clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names.join()]);
}
