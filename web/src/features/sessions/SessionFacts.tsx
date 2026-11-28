import type { ReactNode } from 'react';
import type { ProviderDescriptor, SessionRecord, TaskSpend, UsageTotals } from '../../../../contracts/api.ts';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { duration } from '../../shared/format.ts';
import { costText, taskSpendText, tokensText } from '../../shared/usage.ts';
import { When } from '../../shared/ui.tsx';
import { liveCostText, type LiveCost } from './liveCost.ts';
import { ModelFact } from './ModelFact.tsx';

type Row = [string, ReactNode];

export function Group({ title, rows }: { title: string; rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-caption font-semibold text-muted">{title}</h3>
      <dl className="space-y-2 text-body">
        {rows.map(([term, value]) => <div key={term}><dt className="text-meta text-faint">{term}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
      </dl>
    </section>
  );
}

export function SessionFacts({ record, provider, spend, usage, runtimeName, modeLabel, liveCost = null }: {
  liveCost?: LiveCost | null;
  record: SessionRecord; provider: ProviderDescriptor | null; spend?: TaskSpend | null; usage: UsageTotals; runtimeName: () => string; modeLabel: string;
}) {
  const model: Row[] = record.requestedModel || record.observedModel ? [['Model', <ModelFact record={record} />]] : record.model ? [['Model', <span className="font-mono text-note break-all">{record.model}</span>]] : [];
  const session: Row[] = [
    ['Agent', provider?.name ?? record.provider],
    ['Mode', modeLabel],
    ...(record.persona ? [['Persona', <>{record.persona.name}{record.persona.denies.length ? ` · may not use ${record.persona.denies.join(', ')}` : ''}</>] as Row] : []),
    ...model,
    ...(record.providerSessionId ? [['Agent chat id', (
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate font-mono text-meta" title={record.providerSessionId}>{record.providerSessionId}</span>
        <CopyButton text={record.providerSessionId} label="Copy agent chat id" />
      </span>
    )] as Row] : []),
  ];
  const spent: Row[] = [
    ...(liveCost ? [['This turn so far', liveCostText(liveCost)] as Row] : []),
    ...(spend ? [['Task spend', taskSpendText(spend)] as Row] : []),
    ['Usage', `${costText(usage, runtimeName)} · ${tokensText(usage, runtimeName)}`],
  ];
  const timing: Row[] = [
    ['Started', <When at={record.createdAt} />],
    ['Ran', duration(Math.max(0, new Date(record.updatedAt).getTime() - new Date(record.createdAt).getTime()))],
    ['Events', `${record.events.length + record.droppedEvents}`],
  ];
  return <div className="space-y-4"><Group title="Agent" rows={session} /><Group title="Spend" rows={spent} /><Group title="Timing" rows={timing} /></div>;
}
