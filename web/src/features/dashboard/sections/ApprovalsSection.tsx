import { ArrowRight } from 'lucide-react';
import { APPROVAL_DECIDERS, RISK_TIERS, type RiskTier } from '../../../../../contracts/api.ts';
import { Button, ProjectMark } from '../../../shared/ui.tsx';
import { filterActivity } from '../../audit/index.ts';
import { ChartFrame } from '../../../shared/charts/ChartFrame.tsx';
import { bucketTable, DataTable } from '../../../shared/charts/DataTable.tsx';
import { percent, span, whole } from '../../../shared/charts/format.ts';
import { RankedBars } from '../../../shared/charts/RankedBars.tsx';
import { StackedBars } from '../../../shared/charts/StackedBars.tsx';
import type { Series } from '../../../shared/charts/types.ts';
import { DECIDER } from '../look.ts';
import { chartBuckets, PER_UNIT, RANGE_SPAN, stateOf, sum } from '../model.ts';
import { Section, Sheet } from '../Section.tsx';
import { Fact, Facts } from './Facts.tsx';
import type { SectionProps } from './props.ts';

const TIER: Record<RiskTier, string> = { read: 'Read', write: 'Write files', shell: 'Run commands', network: 'Network', external: 'Outside tools' };

export function ApprovalsSection({ a, onGo, projectName }: SectionProps & { projectName: (id: string) => string }) {
  const { approvals: p } = a;
  const buckets = chartBuckets(a, p.from);
  const series: Series[] = APPROVAL_DECIDERS.map((k) => ({ id: k, label: DECIDER[k].label, swatch: DECIDER[k].swatch, values: p.decided[k] }));
  const shown = series.filter((x) => sum(x.values) > 0);
  const total = sum(series.flatMap((x) => x.values));
  const byPerson = sum(p.decided.person) + sum(p.decided.timeout);
  const tiers = RISK_TIERS.filter((t) => p.tiers[t] > 0).sort((x, y) => p.tiers[y] - p.tiers[x]);
  const toActivity = (search?: string) => { filterActivity({ area: 'approvals', projectId: a.projectId, search }); onGo('activity'); };
  const ruleProject = p.commands[0]?.projectId ?? a.projectId;

  return (
    <Section id="dash-approvals" title="Approvals" lead={`Requests decided ${RANGE_SPAN[a.range]}, by who decided, and how long agents waited for your answer.`}
      actions={<Button tone="quiet" icon={ArrowRight} onClick={() => toActivity()}>Every decision in Activity</Button>}>
      <Sheet>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <ChartFrame title={`Decisions ${PER_UNIT[a.unit]}`} state={stateOf(buckets, p.from, total > 0, `No request needed a decision ${RANGE_SPAN[a.range]}.`)}
            figure={<><span className="font-semibold text-ink">{whole(total)}</span> decided · {percent(byPerson, total)} asked of you</>}
            keys={shown.map((x) => ({ swatch: x.swatch, label: x.label, value: whole(sum(x.values)) }))}
            table={<DataTable caption={`Approval decisions ${PER_UNIT[a.unit]}`} {...bucketTable(buckets, shown, whole)} />}>
            <StackedBars label={`Approval decisions ${PER_UNIT[a.unit]}, by who decided`} buckets={buckets} series={shown} format={whole} onSelect={() => toActivity()} />
          </ChartFrame>
          <Facts label="Waiting for you">
            <Fact term="Your answer, typical" value={p.wait.median === null ? '—' : span(p.wait.median)} note={p.wait.p90 === null ? 'you answered none' : `1 in 10 waited longer than ${span(p.wait.p90)}; ${whole(p.wait.count)} answered`} />
            <Fact term="No answer in time" value={whole(sum(p.decided.timeout))} tone={sum(p.decided.timeout) ? 'warn' : undefined} note="refused when the wait ran out" />
            {p.dangerous > 0 && <Fact term="Flagged dangerous" value={whole(p.dangerous)} tone="bad" note="never settled by a policy or a rule" />}
            {tiers.length > 0 && (
              <div>
                <h4 className="mb-1 text-meta text-muted">What they asked to do</h4>
                <RankedBars label="Requests by what they asked to do" rows={tiers.map((t) => ({ id: t, label: TIER[t], value: p.tiers[t], shown: whole(p.tiers[t]) }))} />
              </div>
            )}
          </Facts>
        </div>
        {p.commands.length > 0 && (
          <div className="mt-6 border-t border-rule pt-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-body font-semibold text-ink">Asked of you most</h3>
              <p className="text-meta text-muted">A command you always allow can become a rule, set in a project's new chat options.
                {ruleProject && <> <button type="button" className="text-live hover:underline" onClick={() => onGo('sessions', ruleProject)}>Open {projectName(ruleProject)}</button></>}</p>
            </div>
            <RankedBars columns label="Commands asked of you most" rows={p.commands.map((c) => ({
              id: `${c.projectId}${c.command}`, value: c.asked, shown: `${whole(c.asked)}×`, openLabel: `Show the decisions on ${c.command} in Activity`,
              label: <code className="font-mono text-note">{c.command}</code>,
              detail: <span className="inline-flex items-center gap-2">{!a.projectId && <ProjectMark id={c.projectId} name={projectName(c.projectId)} />}<span>you allowed {whole(c.allowed)} of {whole(c.asked)}</span></span>,
              onOpen: () => toActivity(c.command),
            }))} />
          </div>
        )}
      </Sheet>
    </Section>
  );
}
