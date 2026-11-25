import { PlayCircle } from 'lucide-react';
import { useState } from 'react';
import type { EvalOverview, EvalReportRow, EvalRun } from '../../../../contracts/knowledge.ts';
import { api } from '../../shared/api.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bay, Button, Details, Pending, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const money = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '< $0.01' : `$${n.toFixed(2)}`);
const share = (n: number | null) => (n === null ? 'no verdict' : `${Math.round(n * 100)}%`);
const SOURCE: Record<string, string> = { 'knowledge-index': 'Knowledge index', documents: 'Documents', graph: 'Graph', 'session-search': 'Conversations' };

function Row({ r }: { r: EvalReportRow }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-rule px-4 py-2 text-note">
      <span className="min-w-0"><span className="font-medium text-ink">{SOURCE[r.sourceId] ?? r.sourceId}</span><span className="text-muted"> · {r.route}</span></span>
      <span className="text-muted">
        <span className="font-semibold text-ink">{share(r.correctness)}</span> of {r.checks - r.inconclusive} found
        {r.inconclusive > 0 && `, ${r.inconclusive} no verdict`} · {Math.round(r.medianLatencyMs)} ms{r.medianTokens !== null && ` · ${r.medianTokens} tokens`}
      </span>
    </li>
  );
}

function RunReport({ run, latest }: { run: EvalRun; latest: boolean }) {
  return (
    <div className="border-t border-rule">
      <div className="flex flex-wrap items-baseline gap-x-2 px-4 pt-3 text-meta text-muted">
        <span className="font-semibold text-ink">{latest ? 'Latest run' : 'Earlier run'}</span>
        <When at={run.at} />
        <span>{run.checks} checks</span>
      </div>
      <ul className="mt-1">{run.report.map((r) => <Row key={`${r.route}/${r.sourceId}`} r={r} />)}</ul>
    </div>
  );
}

// Runs only when the person presses the button, with the estimate on the button itself.
export function EvaluationSection() {
  const overview = useResource<EvalOverview>('/api/knowledge/evaluation');
  const [busy, setBusy] = useState(false);
  const { reload } = overview;
  const d = overview.data;
  const run = async () => {
    setBusy(true);
    try { await api('/api/knowledge/evaluation', { method: 'POST' }); toast({ title: 'Check run finished' }); } catch (e) { toastError('The check run did not finish', e); } finally { setBusy(false); await reload(); }
  };
  return (
    <Bay title="Knowledge check" sub="Asks your knowledge stores questions built from your own projects, whose answers are known, and reports which store finds them and how fast. No question or answer text is kept.">
      {!d && <Pending error={overview.error} failed="The knowledge check could not be read" onRetry={() => void reload()} label="Reading…" shape="rows" rows={2} />}
      {d && (
        <>
          <div className="space-y-2 px-4 py-3.5">
            <p className="text-item text-ink">
              {d.estimate.checks} checks, {d.estimate.modelCalls} embedding calls (about {d.estimate.tokens} tokens): estimated <span className="font-semibold">{money(d.estimate.usd)}</span> of a {money(d.estimate.budgetUsd)} budget.
            </p>
            <p className="text-meta text-muted">Only the embedding model is asked. Results are kept {d.keptDays} days.</p>
            {!d.estimate.withinBudget && (
              <div className="space-y-1">
                <p role="alert" className="text-meta text-bad">Over the check budget, so it will not run.</p>
                <Details className="border-0 pt-0">
                  <p className="text-meta text-muted">Raise the limit in Settings › Advanced.<code className="block">Setting: ACC_EVAL_BUDGET_USD</code></p>
                </Details>
              </div>
            )}
            <Button icon={PlayCircle} busy={busy || d.running} disabled={!d.estimate.withinBudget || d.estimate.checks === 0} onClick={() => void run()}>
              Run the checks ({money(d.estimate.usd)})
            </Button>
          </div>
          {d.runs.length === 0 && <p className="border-t border-rule px-4 py-3 text-note text-muted">No run yet.</p>}
          {d.runs.map((r, i) => <RunReport key={r.runId} run={r} latest={i === 0} />)}
        </>
      )}
    </Bay>
  );
}
