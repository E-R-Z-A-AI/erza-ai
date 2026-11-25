import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunItem, RunItemsResponse } from '../../../../../../contracts/workflows.ts';
import { api } from '../../../../shared/api.ts';

const REFRESH_MS = 2000;

export function useRunItems(runId: string, nodeId: string, live: boolean) {
  const [items, setItems] = useState<RunItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const paged = useRef(false);
  const base = `/api/workflow-runs/${encodeURIComponent(runId)}/items?node=${encodeURIComponent(nodeId)}`;
  useEffect(() => {
    let stop = false;
    const load = () => api<RunItemsResponse>(base).then((r) => { if (stop) return; setItems((was) => [...r.items, ...(was ?? []).filter((i) => i.index > (r.items.at(-1)?.index ?? -1))]); if (!paged.current) setNext(r.next); setError(null); }, (e: Error) => { if (!stop) setError(e.message); });
    void load();
    const timer = live ? setInterval(() => void load(), REFRESH_MS) : undefined;
    return () => { stop = true; clearInterval(timer); };
  }, [base, live, tick]);
  const more = useCallback(() => {
    if (!next) return;
    paged.current = true;
    api<RunItemsResponse>(`${base}&after=${encodeURIComponent(next)}`).then((r) => { setItems((was) => [...(was ?? []).filter((i) => !r.items.some((n) => n.index === i.index)), ...r.items]); setNext(r.next); }, (e: Error) => setError(e.message));
  }, [base, next]);
  const cancel = useCallback((item: RunItem) => item.runId
    ? api(`/api/workflow-runs/${encodeURIComponent(item.runId)}/cancel`, { method: 'POST', body: {} }).then(() => undefined, (e: Error) => setError(e.message))
    : Promise.resolve(), []);
  const retry = useCallback((item: RunItem) => api(`/api/workflow-runs/${encodeURIComponent(runId)}/items/${item.index}/retry?node=${encodeURIComponent(nodeId)}`, { method: 'POST' })
    .then(() => setTick((t) => t + 1), (e: Error) => setError(e.message)), [runId, nodeId]);
  return { items, hasMore: next !== null, error, more, cancel, retry };
}
