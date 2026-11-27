import { ChevronRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { RunTraceNode, RunTraceResponse, RunTraceStepsResponse, TraceStep, TraceTotals } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { TONE_TEXT, type Tone } from '../../../shared/status.ts';
import { Button, Notice, cx } from '../../../shared/ui.tsx';
import { dollars, seconds } from '../runView.ts';
import { usePersonas } from '../../personas/index.ts';
import { TeamPanel } from '../../team/index.ts';

const TONE: Record<string, Tone> = { done: 'ok', finished: 'ok', failed: 'bad', cancelled: 'neutral', waiting: 'warn', running: 'live', pending: 'live' };
const tokenWords = (t: TraceTotals['tokens']) => (t ? `${(t.input + t.output).toLocaleString()} tokens` : 'tokens not recorded');
const totalsLine = (t: TraceTotals) => [seconds(t.ms) || '0 ms', tokenWords(t.tokens), dollars(t.costUsd)].join(' · ');

function Step({ s, onNode, onSession, nested, nameOf }: { s: TraceStep; onNode: (id: string) => void; onSession: (id: string) => void; nested: ReactNode; nameOf: (id: string) => string }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); onNode(s.nodeId); }} data-trace-step={s.nodeId}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2 rounded-box px-2 py-1 text-start text-note hover:bg-sunk">
        <ChevronRight aria-hidden className={cx('size-3.5 self-center text-faint transition-transform rtl:rotate-180', open && 'rotate-90 rtl:rotate-90')} />
        <span className="min-w-0 truncate"><span className="font-medium">{s.nodeId}</span>{s.personaId ? <span className="text-muted"> · {nameOf(s.personaId)}</span> : null}{s.attempt > 1 ? ` · try ${s.attempt}` : ''} <span className={TONE_TEXT[TONE[s.state] ?? 'neutral']}>{s.state}</span>{s.exit ? <span className="text-muted" data-trace-exit={s.exit}> · left by {s.exit}</span> : null}</span>
        <span className="text-end tabular-nums text-muted">{[seconds(s.ms), s.tokens ? tokenWords(s.tokens) : '', s.costUsd === null ? '' : dollars(s.costUsd)].filter(Boolean).join(' · ')}</span>
      </button>
      {open && (
        <div className="ms-7 space-y-1 pb-1 text-meta text-muted">
          <p>Started {new Date(s.startedAt).toLocaleString()}. {s.tokens ? tokenWords(s.tokens) : 'Tokens not recorded for this step.'} {s.costUsd === null ? 'Cost not reported.' : `Cost ${dollars(s.costUsd)}.`}</p>
          {s.resumed !== undefined && <p data-trace-resumed>{s.resumed ? 'Continued the session of an earlier step.' : 'Started a fresh session.'}</p>}
          {s.received && <p data-trace-received>{s.received.length ? <>Was handed {s.received.map((r, i) => <span key={r.key}>{i ? ', ' : ''}<span className="font-medium">{r.key}</span> from {r.from.join(', ') || 'no step'}{r.truncated ? ' (cut)' : ''}</span>)}.</> : 'Was handed nothing from earlier steps.'}</p>}
          {s.error && <p className="text-bad">{s.error}</p>}
          {s.sessionId && <Button tone="quiet" onClick={() => onSession(s.sessionId!)}>Open the persona session</Button>}
          {s.sessionId && s.personaId && <TeamPanel sessionId={s.sessionId} isLead onOpen={onSession} />}
        </div>
      )}
      {nested}
    </li>
  );
}

function Node({ n, onNode, onSession, child, nameOf }: { n: RunTraceNode; onNode: (id: string) => void; onSession: (id: string) => void; child?: boolean; nameOf: (id: string) => string }) {
  const under = (c: RunTraceNode) => <Node key={c.runId} n={c} onNode={onNode} onSession={onSession} nameOf={nameOf} child />;
  const [later, setLater] = useState<{ steps: TraceStep[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const seen = new Set(n.steps.map((s) => `${s.visit}.${s.attempt}`));
  const steps = [...n.steps, ...(later?.steps ?? []).filter((s) => !seen.has(`${s.visit}.${s.attempt}`))];
  const more = later ? later.more : n.stepsMore;
  const fetchMore = () => {
    const last = steps.at(-1);
    api<RunTraceStepsResponse>(`/api/workflow-runs/${encodeURIComponent(n.runId)}/trace/steps?after=${last ? `${last.visit}.${last.attempt}` : '0.0'}`)
      .then((r) => { setFailed(null); setLater({ steps: [...(later?.steps ?? []), ...r.steps], more: r.more }); }, (e: Error) => setFailed(e.message));
  };
  const linked = new Set(steps.map((s) => s.nodeId));
  return (
    <div className={cx('space-y-1', child && 'ms-4 border-s border-rule ps-2')}>
      <p className="text-note font-semibold">{child ? 'Child run' : 'This run'} <span className={cx('font-medium', TONE_TEXT[TONE[n.status] ?? 'neutral'])}>{n.status}</span> <span className="font-normal tabular-nums text-muted">{totalsLine(n.totals)}</span></p>
      <ul aria-label="Steps" className="space-y-0.5">{steps.map((s) => <Step key={`${s.visit}-${s.attempt}`} s={s} onNode={onNode} onSession={onSession} nameOf={nameOf} nested={steps.find((x) => x.nodeId === s.nodeId) === s ? n.children.filter((c) => c.parentNodeId === s.nodeId).map(under) : null} />)}</ul>
      {more && <Button tone="quiet" onClick={fetchMore}>Show more steps</Button>}
      {failed && <p className="text-meta text-bad">{failed}</p>}
      {n.children.filter((c) => !c.parentNodeId || !linked.has(c.parentNodeId)).map(under)}
      {n.cut && <p className="text-meta text-faint">More child runs exist than are shown here.</p>}
    </div>
  );
}

export function RunTrace({ runId, live, onNode, onSession }: { runId: string; live: boolean; onNode: (id: string) => void; onSession: (id: string) => void }) {
  const [trace, setTrace] = useState<RunTraceNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { personas } = usePersonas();
  const nameOf = (id: string) => personas?.find((p) => p.id === id)?.name ?? id;
  useEffect(() => {
    let stop = false;
    const load = () => api<RunTraceResponse>(`/api/workflow-runs/${encodeURIComponent(runId)}/trace`).then((r) => { if (!stop) { setTrace(r.trace); setError(null); } }, (e: Error) => { if (!stop) setError(e.message); });
    void load();
    const timer = live ? setInterval(() => void load(), 2000) : undefined;
    return () => { stop = true; clearInterval(timer); };
  }, [runId, live]);
  if (error) return <Notice tone="bad" title="The trace did not load">{error}</Notice>;
  if (!trace) return <p role="status" className="text-note text-muted">Loading the trace…</p>;
  return (
    <section aria-label="Run trace" className="space-y-2">
      <p className="text-note text-muted">Total: <span className="tabular-nums" data-testid="trace-total">{totalsLine(trace.totals)}</span></p>
      <Node n={trace} onNode={onNode} onSession={onSession} nameOf={nameOf} />
    </section>
  );
}
