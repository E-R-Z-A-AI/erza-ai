import { Download, FlaskConical, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { TRIAL_PERIODS, type ProjectListItem, type TrialExport, type TrialPeriod, type TrialResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { exactly } from '../../shared/format.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button, Details, EmptyState, Filter, Notice, PageHeader, Pending, Tabs } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { saveFile, trialCsv } from './exportFile.ts';
import { TRIAL_TABS, TRIAL_TAB_LABEL, sectionsOf, type TrialTab } from './groups.ts';
import { MarksPanel } from './MarksPanel.tsx';
import { ReadingPanel } from './ReadingPanel.tsx';
import { SectionCard } from './SectionCard.tsx';

const PERIOD_LABEL: Record<TrialPeriod, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export function TrialView({ projects, onGo }: { projects: ProjectListItem[] | null; onGo: (view: string, projectId?: string | null) => void }) {
  const [period, setPeriod] = useState<TrialPeriod>('30d');
  const [projectId, setProjectId] = useState('');
  const [tab, setTab] = useState<TrialTab>('verdict');
  const [saving, setSaving] = useState(false);
  const { data, error, reload } = useResource<TrialResponse>(`/api/trial?period=${period}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`);

  const save = async (format: 'json' | 'csv') => {
    setSaving(true);
    try {
      const e = await api<TrialExport>(`/api/trial/export?period=${period}`);
      const name = `erza-field-trial-${period}-${e.generatedAt.slice(0, 10)}.${format}`;
      if (format === 'json') saveFile(name, JSON.stringify(e, null, 2), 'application/json');
      else saveFile(name, trialCsv(e), 'text/csv;charset=utf-8');
    } catch (err) { toastError('Could not export the figures', err); }
    finally { setSaving(false); }
  };

  const reading = data?.sections.find((s) => s.id === 'reading');
  const empty = data && data.sections.every((s) => s.measures.every((m) => m.now.count === 0));
  const late = data && [data.reach.audit, data.reach.sessions].some((at) => at !== null && at > data.from);
  return (
    <div className="space-y-6">
      <PageHeader title="Field trial"
        sub={<>A temporary instrument for trying ERZA on real work: how often each part was used and what came of it, counted only from what this computer recorded, with your own verdict beside the numbers. Nothing leaves the machine.</>}
        actions={<>
          <Button icon={Download} busy={saving} onClick={() => void save('csv')} title="Every project and all projects, one row per measure">Save CSV</Button>
          <Button icon={Download} busy={saving} onClick={() => void save('json')}>Save JSON</Button>
        </>} />

      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Projects" value={projectId} onChange={setProjectId} all="All projects" options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        <Filter label="Period" value={period} onChange={(v) => setPeriod(v as TrialPeriod)} all={null} options={TRIAL_PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
        <Button icon={RefreshCw} onClick={() => void reload()}>Refresh</Button>
      </div>

      {data && (
        <div role="status" className="flex gap-2 text-meta text-muted">
          <FlaskConical aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" />
          <div className="max-w-[80ch] space-y-1.5">
            <p>
              From <time dateTime={data.from} title={exactly(data.from)}>{day(data.from)}</time> to now, against the {PERIOD_LABEL[period].toLowerCase().replace('last ', '')} before.
              {' '}Below {data.minCount} behind a figure it says too few to judge, and no period is compared unless both reach {data.minCount}.
              {' '}No score is made from these numbers. This page is a trial and goes away when the trial ends.
            </p>
            <Details className="border-0 pt-0">
              <p className="text-meta text-muted">Turn off this page in Settings › Advanced.<code className="block">Setting: ACC_TRIAL=0</code></p>
            </Details>
          </div>
        </div>
      )}
      {late && <Notice tone="warn" title="Part of this period was not recorded">The records start {day([data.reach.audit, data.reach.sessions].filter((x): x is string => x !== null && x > data.from).sort()[0])}, after the period begins, so its first days count nothing.</Notice>}
      {data && error && <Notice tone="warn" title="Could not refresh the figures" onRetry={() => void reload()}>{error}</Notice>}
      {!data && <Pending error={error} failed="Could not read the figures" onRetry={() => void reload()} label="Counting…" rows={4} />}

      {empty && (
        <EmptyState icon={FlaskConical} title="Nothing recorded in this period yet">
          The figures appear as chats finish and features are used. Each finished chat can be marked useful, partly or wasted, under the chat or here.
        </EmptyState>
      )}
      {data && !empty && (
        <>
          <Tabs label="Field trial sections" value={tab} onChange={setTab} tabs={TRIAL_TABS.map((t) => ({ value: t, label: TRIAL_TAB_LABEL[t] }))} />
          {tab === 'verdict' && <MarksPanel key={`${period}-${projectId}`} data={data} onMarked={() => void reload()} onGo={onGo} />}
          {tab === 'verdict' && reading && <ReadingPanel section={reading} readings={data.readings} onGo={onGo} />}
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {sectionsOf(data.sections, tab).filter((s) => s !== reading).map((s) => <SectionCard key={s.id} s={s} />)}
          </div>
        </>
      )}
    </div>
  );
}
