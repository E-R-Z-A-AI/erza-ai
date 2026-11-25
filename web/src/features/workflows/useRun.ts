import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { fold, RUN_DONE, type EngineEvent, type NodeRun, type RunDetail } from './runView.ts';

// One test run on the canvas: started here or reopened from the past, read by sequence number so a reconnect loses nothing.
export function useRun(workflowId: string) {
  const [runId, setRunId] = useState<string | null>(null);
  const [events, setEvents] = useState<EngineEvent[]>([]);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [changes, setChanges] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const refreshRuns = useCallback(() => setChanges((n) => n + 1), []);

  useEffect(() => {
    if (!runId) return;
    let stop = false;
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const run = (await api<{ run: RunDetail }>(`/api/workflow-runs/${runId}`)).run;  // status first: events read after a finished status are complete
        const got = await api<{ events: EngineEvent[] }>(`/api/workflow-runs/${runId}/events?fromSeq=${seq}`);
        if (stop) return;
        if (got.events.length) { seq = got.events[got.events.length - 1].seq; setEvents((was) => [...was, ...got.events]); }
        setDetail(run);
        if (RUN_DONE.includes(run.status)) { refreshRuns(); return; }
      } catch (e) { if (!stop) setError((e as Error).message); }
      timer = setTimeout(() => { void tick(); }, settings.builderRunPollMs);
    };
    void tick();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [runId, refreshRuns]);

  const shown = useRef<string | null>(null);
  const open = useCallback((id: string | null) => {
    if (id !== null && id === shown.current) return;
    shown.current = id;
    setEvents([]); setDetail(null); setError(null); setRunId(id);
  }, []);
  const start = useCallback(async (input: Record<string, unknown>, stopAfter?: string) => {
    setError(null);
    try {
      const { runId: id } = await api<{ runId: string }>(`/api/workflows/${encodeURIComponent(workflowId)}/runs`, { method: 'POST', body: { input, ...(stopAfter ? { stopAfter } : {}) } });
      open(id);
      refreshRuns();
    } catch (e) { setError((e as Error).message); }
  }, [workflowId, open, refreshRuns]);
  const answer = useCallback(async (interruptId: string, decision: 'approve' | 'reject') => {
    if (!runId) return;
    try { await api(`/api/workflow-runs/${runId}/interrupts/${interruptId}`, { method: 'POST', body: { decision } }); } catch (e) { setError((e as Error).message); }
  }, [runId]);
  // Inside ERZA nobody sits at the staff desk, so the tester ends a handoff by the exit it would take.
  const endHandoff = useCallback(async (outcome: 'back' | 'timeout') => {
    if (!runId) return;
    try { await api(`/api/workflow-runs/${runId}/handoff`, { method: 'POST', body: { outcome } }); } catch (e) { setError((e as Error).message); }
  }, [runId]);
  const cancel = useCallback(async () => { if (runId) try { await api(`/api/workflow-runs/${runId}/cancel`, { method: 'POST', body: {} }); } catch (e) { setError((e as Error).message); } }, [runId]);

  const nodes: Record<string, NodeRun> | null = useMemo(() => (runId ? fold(events) : null), [runId, events]);
  return { runId, detail, nodes, changes, error, start, open, answer, cancel, endHandoff };
}
