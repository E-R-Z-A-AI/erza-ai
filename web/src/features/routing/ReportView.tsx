import { useState } from 'react';
import type { RoutingProposalsResponse, RoutingReport } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const pct = (n: number | null) => (n === null ? 'too few to say' : `${Math.round(n * 100)}%`);
const usd = (n: number | null) => (n === null ? 'unknown' : `$${n.toFixed(2)}`);

export function ReportView({ projectId }: { projectId?: string }) {
  const { data, error } = useResource<RoutingReport>(`/api/routing/report${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`);
  const proposals = useResource<RoutingProposalsResponse>(`/api/routing/proposals${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`);
  const [failed, setFailed] = useState<string | null>(null);
  const apply = async (id: string) => {
    setFailed(null);
    try { await api('/api/routing/proposals/apply', { method: 'POST', body: { id } }); await proposals.reload(); } catch (e) { setFailed((e as Error).message); }
  };
  if (error) return <Notice tone="bad" title="The routing report did not load">{error}</Notice>;
  if (!data) return null;
  const rows: [string, string][] = [
    ['Cost per accepted result', `${usd(data.costPerAccepted)} (includes ${data.reviewMinutes} review minutes at $${data.personUsdPerHour} an hour)`],
    ['First pass', pct(data.firstPassRate)],
    ['Rework', pct(data.reworkRate)],
    ['Work failures', `${data.workFailures} of ${data.turns - data.startFailures} turns (${pct(data.workFailureRate)}); ${data.startFailures} never started`],
    ['Retried on a stronger tier', `${data.escalated} of ${data.items} items`],
    ['Routing changed the pick', `${data.changed} of ${data.routed} starts; you overrode ${data.overridden}`],
    ['Started below the floor', String(data.belowFloor)],
    ['Spend at most saved', `${usd(data.savingAtMostUsd)} (priced ${data.coverage.priced} of ${data.coverage.total} starts)`],
  ];
  return (
    <Panel label="Routing report" title={`Routing, last ${data.days} days`}>
      {data.routed === 0 ? <p className="px-4 py-3 text-body text-muted">No routed work has finished yet.</p> : (
        <dl className="divide-y divide-rule">
          {rows.map(([k, v]) => <div key={k} className="grid gap-1 px-4 py-2 text-body sm:grid-cols-[14rem_1fr]"><dt className="text-muted">{k}</dt><dd className="text-ink">{v}</dd></div>)}
        </dl>
      )}
      {data.cells.length > 0 && (
        <ul className="divide-y divide-rule border-t border-rule">
          {data.cells.map((c) => <li key={`${c.kind}${c.size}${c.tier}`} className="px-4 py-2 text-meta text-muted">{c.kind} {c.size} on {c.tier}: {c.enough ? `${pct(c.reworkRate)} reworked, ${pct(c.firstPassRate)} first pass` : 'too few to say'} ({c.rows} finished)</li>)}
        </ul>
      )}
      {proposals.data && proposals.data.proposals.length > 0 && (
        <ul className="divide-y divide-rule border-t border-rule" aria-label="Proposals">
          {proposals.data.proposals.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-body">
              <span className="text-ink">{p.text}</span>
              <Button onClick={() => void apply(p.id)}>Apply</Button>
            </li>
          ))}
        </ul>
      )}
      {failed && <Notice tone="bad" title="Not applied">{failed}</Notice>}
      <p className="border-t border-rule px-4 py-2.5 text-meta text-faint">{data.note}</p>
    </Panel>
  );
}
