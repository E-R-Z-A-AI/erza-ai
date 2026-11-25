import { SESSION_ENDINGS } from '../../../../../contracts/api.ts';
import { ChartFrame } from '../../../shared/charts/ChartFrame.tsx';
import { bucketTable, DataTable } from '../../../shared/charts/DataTable.tsx';
import { percent, span, whole } from '../../../shared/charts/format.ts';
import { StackedBars } from '../../../shared/charts/StackedBars.tsx';
import type { Series } from '../../../shared/charts/types.ts';
import { DrillList } from '../DrillList.tsx';
import { ENDING } from '../look.ts';
import { chartBuckets, PER_UNIT, RANGE_SPAN, stateOf, sum } from '../model.ts';
import { Section, Sheet } from '../Section.tsx';
import { Fact, Facts } from './Facts.tsx';
import type { SectionProps } from './props.ts';

const ORIGIN = 'outcomes';

export function OutcomesSection({ a, names, onGo, drill, setDrill }: SectionProps) {
  const { sessions: s } = a;
  const buckets = chartBuckets(a, s.from);
  const series: Series[] = SESSION_ENDINGS.map((k) => ({ id: k, label: ENDING[k].label, swatch: ENDING[k].swatch, values: s.ended[k] }));
  const shown = series.filter((x) => sum(x.values) > 0);
  const finished = s.evidence.finished;
  const completed = sum(s.ended.completed);
  const { evidence: e } = s;
  const table = bucketTable(buckets, shown, whole);
  const open = (i: number, id: string | null) => setDrill({
    origin: ORIGIN, bucket: i, kind: 'ended', from: buckets[i].start, to: buckets[i].end, ...(id ? { status: id } : {}),
    title: `${id ? ENDING[id as keyof typeof ENDING].label : 'Ended'}, ${buckets[i].long}`,
  });

  return (
    <Section id="dash-outcomes" title="Is the work landing?" lead={`How chats that ended ${RANGE_SPAN[a.range]} ended, how long their turns ran, and what their evidence warned about. A completed chat is an agent that finished, not work you accepted.`}>
      <Sheet>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <ChartFrame title={`Chats ended ${PER_UNIT[a.unit]}`} state={stateOf(buckets, s.from, finished > 0, `No chat ended ${RANGE_SPAN[a.range]}.`)}
            figure={<><span className="font-semibold text-ink">{whole(finished)}</span> ended</>}
            keys={shown.map((x) => ({ swatch: x.swatch, label: x.label, value: whole(sum(x.values)) }))}
            table={<DataTable caption={`Chats ended ${PER_UNIT[a.unit]}`} {...table} />}>
            <StackedBars label={`Chats ended ${PER_UNIT[a.unit]}, by how they ended`} buckets={buckets} series={shown} format={whole}
              selected={drill?.origin === ORIGIN ? drill.bucket : null} onSelect={open} />
          </ChartFrame>
          <Facts label="How the work went">
            <Fact term="Completed" value={percent(completed, finished)} note={finished ? `${whole(completed)} of ${whole(finished)} that ended` : 'none ended'} />
            <Fact term="Turn time, typical" value={s.work.median === null ? '—' : span(s.work.median)} note={s.work.p90 === null ? 'no finished chat' : `1 in 10 ran longer than ${span(s.work.p90)}`} />
            <Fact term="Evidence warned" value={percent(e.warned, finished)} tone={e.warned ? 'warn' : undefined}
              note={finished ? <>{whole(e.failedCommand)} ran a command that failed{e.checked ? <>; {whole(e.unchecked)} of {whole(e.checked)} in software projects changed code and ran no check after</> : null}</> : 'none ended'} />
            <p className="text-meta text-faint">Possible secrets are found only when a chat's evidence is opened, from its diff, so they are not counted here.</p>
          </Facts>
        </div>
        {drill?.origin === ORIGIN && <DrillList ask={drill} projectId={a.projectId} names={names} onGo={onGo} onClose={() => setDrill(null)} />}
      </Sheet>
    </Section>
  );
}
