import { useState } from 'react';
import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { settings } from '../../../shared/settings.ts';
import { Notice, Skeleton, Tabs } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { velocityLine } from '../estimateWords.ts';
import { WorkPage, workHref } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { ApprovedByRound } from './ApprovedByRound.tsx';
import { CostByRound } from './CostByRound.tsx';
import { EstimateAgainstCost } from './EstimateAgainstCost.tsx';
import { reportsPath } from './reportsApi.ts';
import { TimeSplit } from './TimeSplit.tsx';
import { WaitingForYou } from './WaitingForYou.tsx';

const CHOICES = [Math.ceil(settings.reportPeriods / 2), settings.reportPeriods];

export function ReportsPage({ project }: { project: ProjectListItem }) {
  const [periods, setPeriods] = useState(settings.reportPeriods);
  const data = useResource<WorkReports>(reportsPath(project.id, periods));
  useLiveRefresh(['board-changed'], () => { void data.reload(); });
  const r = data.data;
  const unit = r?.by === 'week' ? 'weeks' : 'rounds';
  const nothing = !!r && r.velocity.cardsApproved === 0 && r.periods.every((p) => p.approved === 0) && r.estimates.rows.length === 0;
  return (
    <WorkPage projectId={project.id} page="reports" title="Reports" sub="Pace, cost, waiting and estimates.">
      {!r && !data.error && <Skeleton rows={3} />}
      {data.error && !r && <Notice tone="bad" title="Reports could not be read" onRetry={() => void data.reload()}>{data.error}</Notice>}
      {r && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p aria-label="Velocity" className="max-w-[80ch] text-body text-muted">{velocityLine(r.velocity)}</p>
            <Tabs label={`How many ${unit} to show`} value={String(periods)} onChange={(v) => setPeriods(Number(v))} tabs={[...new Set(CHOICES)].map((n) => ({ value: String(n), label: `Last ${n} ${unit}` }))} />
          </div>
          {nothing && <p className="text-body text-muted">Nothing to chart yet. Charts appear after you approve the first card. <a href={workHref(project.id)} className="text-ink underline">Open the board</a></p>}
          {!nothing && (
            <div className="space-y-10">
              <div className="grid gap-10 lg:grid-cols-2">
                <ApprovedByRound projectId={project.id} reports={r} />
                <CostByRound projectId={project.id} reports={r} />
              </div>
              <WaitingForYou projectId={project.id} queue={r.queue} />
              <EstimateAgainstCost projectId={project.id} prefix={prefixOf(project.name)} estimates={r.estimates} />
              <TimeSplit time={r.time} />
            </div>
          )}
        </>
      )}
    </WorkPage>
  );
}
