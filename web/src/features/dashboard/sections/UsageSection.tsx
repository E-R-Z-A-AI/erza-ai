import { useState } from 'react';
import { bucketTable, DataTable } from '../../../shared/charts/DataTable.tsx';
import { ChartFrame } from '../../../shared/charts/ChartFrame.tsx';
import { compact, money, moneyTick } from '../../../shared/charts/format.ts';
import { StackedBars } from '../../../shared/charts/StackedBars.tsx';
import type { Series } from '../../../shared/charts/types.ts';
import { DrillList } from '../DrillList.tsx';
import { AGENT_SWATCHES, TOKEN_KINDS } from '../look.ts';
import { agentLabel, chartBuckets, PER_UNIT, RANGE_SPAN, stateOf, sum } from '../model.ts';
import { Section, Sheet } from '../Section.tsx';
import { Segmented } from '../Segmented.tsx';
import type { SectionProps } from './props.ts';

type Split = 'kind' | 'agent';
const ORIGIN = 'usage';

export function UsageSection({ a, names, onGo, drill, setDrill }: SectionProps) {
  const [split, setSplit] = useState<Split>('kind');
  const buckets = chartBuckets(a, a.usage.from);
  const n = buckets.length;
  const list = a.usage.series;
  const label = (i: number) => agentLabel(list[i].provider, list[i].model, names);
  const at = (pick: (s: (typeof list)[number]) => number[]) => Array.from({ length: n }, (_, i) => list.reduce((t, s) => t + pick(s)[i], 0));

  const byKind: Series[] = (['fresh', 'output'] as const).map((k) => ({ id: k, label: TOKEN_KINDS[k].label, swatch: TOKEN_KINDS[k].swatch, values: at((s) => s[k]) }));
  const byAgent: Series[] = list.filter((s) => s.tokensReported).map((s, i) => ({ id: String(list.indexOf(s)), label: label(list.indexOf(s)), swatch: AGENT_SWATCHES[i % AGENT_SWATCHES.length], values: s.fresh.map((f, j) => f + s.output[j]) }));
  const tokenSeries = split === 'kind' ? byKind : byAgent;
  const tokens = sum(byKind.flatMap((s) => s.values));
  const cachedPer = at((s) => s.cached);
  const cached = sum(cachedPer);

  const priced = list.filter((s) => s.costReported);
  const costSeries: Series[] = priced.map((s, i) => ({ id: String(list.indexOf(s)), label: label(list.indexOf(s)), swatch: AGENT_SWATCHES[i % AGENT_SWATCHES.length], values: s.cost }));
  const cost = sum(costSeries.flatMap((s) => s.values));
  const unpriced = list.filter((s) => !s.costReported && s.tokensReported);
  const gaps = buckets.map((_, i) => {
    const ran = unpriced.filter((s) => s.fresh[i] + s.output[i] > 0).map((s) => label(list.indexOf(s)));
    return ran.length ? `No cost reported: ${ran.join(', ')} report tokens only.` : null;
  });
  const missingNames = (ids: string[]) => ids.map((id) => names(id)).join(', ');

  const open = (origin: string) => (i: number, id: string | null) => {
    const s = id !== null && /^\d+$/.test(id) ? list[Number(id)] : null;
    setDrill({ origin, bucket: i, kind: 'usage', from: buckets[i].start, to: buckets[i].end, title: `Chats with usage, ${buckets[i].long}${s ? ` · ${label(list.indexOf(s))}` : ''}`, ...(s && s.provider ? { provider: s.provider, model: s.model } : {}) });
  };
  const tokenState = stateOf(buckets, a.usage.from, tokens > 0, `No tokens were reported ${RANGE_SPAN[a.range]}.`);
  const costState = stateOf(buckets, a.usage.from, cost > 0 || gaps.some(Boolean), priced.length || unpriced.length ? `No cost was reported ${RANGE_SPAN[a.range]}.` : `No chat spent anything ${RANGE_SPAN[a.range]}.`);
  const tokenTable = bucketTable(buckets, tokenSeries, compact);
  tokenTable.columns.push({ label: 'Re-read from cache', numeric: true });
  tokenTable.rows.forEach((row, i) => row.push(buckets[i].before ? 'no record' : compact(cachedPer[i])));
  const costTable = bucketTable(buckets, costSeries, money, gaps);

  return (
    <Section id="dash-usage" title="Usage and cost" lead={`What chats spent ${RANGE_SPAN[a.range]}, as each agent reported it. Click a bar for the chats behind it.`}>
      <Sheet>
        <div className="grid grid-cols-1 gap-x-8 gap-y-8 xl:grid-cols-2">
          <ChartFrame title={`Tokens ${PER_UNIT[a.unit]}`} state={tokenState}
            figure={<><span className="text-ink font-semibold">{compact(tokens)}</span> tokens, new input and output · {compact(cached)} more re-read from cache, not counted in the bars{a.usage.tokensMissing.length ? ` · ${missingNames(a.usage.tokensMissing)} report no tokens` : ''}</>}
            keys={tokenSeries.map((s) => ({ swatch: s.swatch, label: s.label, value: compact(sum(s.values)) }))}
            actions={<Segmented label="Split tokens by" value={split} onChange={setSplit} choices={[{ value: 'kind', label: 'Type' }, { value: 'agent', label: 'Agent' }]} />}
            table={<DataTable caption={`Tokens ${PER_UNIT[a.unit]}`} {...tokenTable} />}>
            <StackedBars label={`Tokens ${PER_UNIT[a.unit]}, by ${split === 'kind' ? 'type' : 'agent'}`} buckets={buckets} series={tokenSeries} format={compact}
              selected={drill?.origin === `${ORIGIN}-tokens` ? drill.bucket : null} onSelect={open(`${ORIGIN}-tokens`)} />
          </ChartFrame>
          <ChartFrame title={`Cost ${PER_UNIT[a.unit]}`} state={costState}
            figure={<><span className="text-ink font-semibold">{money(cost)}</span> reported{a.usage.costMissing.length ? <> · <span className="text-warn">{missingNames(a.usage.costMissing)} report no cost</span>, so their work is not in these bars</> : ''}</>}
            keys={costSeries.map((s) => ({ swatch: s.swatch, label: s.label, value: money(sum(s.values)) }))}
            table={<DataTable caption={`Cost ${PER_UNIT[a.unit]}`} {...costTable} />}>
            <StackedBars label={`Cost ${PER_UNIT[a.unit]} in US dollars, by agent`} buckets={buckets} series={costSeries} format={money} tick={moneyTick} gaps={gaps}
              selected={drill?.origin === `${ORIGIN}-cost` ? drill.bucket : null} onSelect={open(`${ORIGIN}-cost`)} />
          </ChartFrame>
        </div>
        {drill?.origin.startsWith(ORIGIN) && <DrillList ask={drill} projectId={a.projectId} names={names} onGo={onGo} onClose={() => setDrill(null)} />}
      </Sheet>
    </Section>
  );
}
