import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.ts';
import { settings } from './settings.ts';

interface Loaded<T> { path: string | null; data: T | null; error: string | null }

const cache = new Map<string, unknown>();

function remember(path: string, data: unknown) {
  cache.delete(path);
  cache.set(path, data);
  if (cache.size > settings.resourceCacheEntries) cache.delete(cache.keys().next().value!);
}

// A screen that crashed on what it was given starts again from fresh answers, not the cached ones.
export const clearResourceCache = (): void => cache.clear();

// Screens that ask for the same path at once share one request.
const pending = new Map<string, Promise<unknown>>();
function shared<T>(path: string): Promise<T> {
  let p = pending.get(path);
  if (!p) { p = api<T>(path).finally(() => pending.delete(path)); pending.set(path, p); }
  return p as Promise<T>;
}

const cached = <T>(path: string | null): T | null => (path && cache.has(path) ? (cache.get(path) as T) : null);

// A response is shown only for the path it was asked for: a late answer after a switch is never displayed.
export function useResource<T>(path: string | null) {
  const [state, setState] = useState<Loaded<T>>({ path, data: cached<T>(path), error: null });
  const inFlight = useRef<AbortController | null>(null);

  // join: a first load shares a request already on its way; a reload asks afresh, since it may follow a change that
  // request was sent before.
  const load = useCallback(async (join: boolean) => {
    inFlight.current?.abort();
    if (!path) return;
    const abort = new AbortController();
    inFlight.current = abort;
    try {
      const data = await (join ? shared<T>(path) : api<T>(path));
      if (abort.signal.aborted) return;
      remember(path, data);
      setState({ path, data, error: null });
    } catch (e) {
      if (abort.signal.aborted || (e as Error).name === 'AbortError') return;
      // A failed refresh keeps what was already shown for this path, beside the error.
      setState((s) => ({ path, data: s.path === path ? s.data : cached<T>(path), error: (e as Error).message }));
    }
  }, [path]);
  const reload = useCallback(() => load(false), [load]);

  useEffect(() => {
    void load(true);
    return () => inFlight.current?.abort();
  }, [load]);

  // An answer a change just returned is newer than any load still on its way, so that load is dropped.
  const replace = useCallback((data: T) => {
    inFlight.current?.abort();
    if (path) remember(path, data);
    setState({ path, data, error: null });
  }, [path]);
  const current = state.path === path ? state : { data: cached<T>(path), error: null };
  return { data: current.data, error: current.error, reload, replace };
}
