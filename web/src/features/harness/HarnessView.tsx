import { useState } from 'react';
import type { HarnessWorkspace, TasksResponse } from '../../../../contracts/api.ts';
import { isolateNext, saveDraft } from '../../shared/draft.ts';
import { Details, Notice, PageHeader, Skeleton, Tabs } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { TasksView } from '../tasks/index.ts';
import { StudyNotice, useStudyGate } from '../what-runs/index.ts';
import { AskAgent } from './AskAgent.tsx';
import { DecisionsTab } from './DecisionsTab.tsx';
import { HandoffsTab } from './HandoffsTab.tsx';
import { HarnessIntro } from './HarnessIntro.tsx';
import { LessonsTab, MoreTab } from './LibraryTabs.tsx';
import { keepTab, openingTab, readTab, TABS } from './openingTab.ts';
import type { Desk, Tab } from './parts.tsx';
import { SpecsTab } from './SpecsTab.tsx';

const isTab = (v: string | undefined): v is Tab => TABS.includes(v as Tab);

// The tab, and optionally a record in it, ride in the address after the project (#/harness/<project>/<tab>/<record>).
const fromAddress = (): { tab: Tab | null; key: string | null } => {
  const [, , t, key] = window.location.hash.replace(/^#\/?/, '').split('/');
  return isTab(t) ? { tab: t, key: key ? decodeURIComponent(key) : null } : { tab: null, key: null };
};

export function HarnessView({ projectId, onGo }: { projectId: string; onGo: (view: string) => void }) {
  const { data, error, reload } = useResource<HarnessWorkspace>(`/api/projects/${projectId}/harness`);
  const tasksResource = useResource<TasksResponse>(`/api/projects/${projectId}/tasks`);
  const taskRows = tasksResource.data?.tasks;
  const [chosen, setChosen] = useState<Tab | null>(() => fromAddress().tab ?? readTab(projectId));
  const [picked, setPicked] = useState<Partial<Record<Tab, string | null>>>(() => { const a = fromAddress(); return a.tab && a.key ? { [a.tab]: a.key } : {}; });
  // An address naming another tab while this screen stays open (a link, an old #/tasks address) moves to that tab.
  const [address, setAddress] = useState(window.location.hash);
  if (address !== window.location.hash) {
    setAddress(window.location.hash);
    const asked = fromAddress();
    if (asked.tab) setChosen(asked.tab);
    if (asked.tab && asked.key) setPicked((p) => ({ ...p, [asked.tab!]: asked.key }));
  }

  const study = useStudyGate(projectId, onGo);

  const show = (next: Tab, key?: string | null) => {
    setChosen(next);
    keepTab(projectId, next);
    if (key !== undefined) setPicked((p) => ({ ...p, [next]: key }));
    window.history.replaceState(null, '', `#/harness/${projectId}/${next}`);
  };
  const desk: Desk = {
    projectId,
    tasks: new Map((taskRows ?? []).map((t) => [t.id, t])),
    jump: (next, key) => show(next, key),
    toSession: (draft, apart) => study.ask(() => { saveDraft(projectId, draft); if (apart) isolateNext(projectId); onGo('sessions'); }, 'Continue'),
  };
  const select = (t: Tab) => (key: string | null) => setPicked((p) => ({ ...p, [t]: key }));
  const counts: Record<Tab, number | undefined> = {
    specs: data?.specs.length, tasks: taskRows?.length ?? (tasksResource.error ? 0 : undefined), decisions: data?.decisions.length, handoffs: data?.handoffs.length, lessons: data?.lessons.length,
    more: data?.shelves.reduce((n, s) => n + s.docs.length, 0),
  };
  const tab = chosen ?? openingTab(null, null, error ? { ...counts, specs: 0, decisions: 0, handoffs: 0, lessons: 0, more: 0 } : counts);
  const LABEL: Record<Tab, string> = { specs: 'Specs', tasks: 'Tasks', decisions: 'Decisions', handoffs: 'Handoffs', lessons: 'Lessons', more: 'More' };

  return (
    <div className="space-y-5">
      <PageHeader title="Harness" sub="The project's notebook, kept by your agents so every new chat knows the plan." />
      <HarnessIntro />
      {study.study && <StudyNotice onGo={onGo} />}
      {error && <Notice tone="bad" title="Could not read the harness folder" onRetry={() => void reload()}>{error}</Notice>}
      {data && data.truncated.length > 0 && (
        <Notice tone="warn" title="Some folders are cut short">
          Only the first records of some harness folders are listed.
          <Details className="mt-2 border-0 pt-0">
            <p className="text-meta text-muted">Cut short: <span className="font-mono">{data.truncated.map((f) => `.agents/${f}/`).join(', ')}</span>. Raise the limit in Settings › Advanced.<code className="block">Setting: ACC_HARNESS_RECORD_LIMIT</code></p>
          </Details>
        </Notice>
      )}
      <Tabs label="Harness records" value={tab ?? ('' as Tab)} onChange={(t) => show(t)} tabs={TABS.map((t) => ({ value: t, label: LABEL[t], count: counts[t] }))} />
      {tab && <AskAgent tab={tab} desk={desk} specs={data?.specs.length ?? 0} />}
      <div role="tabpanel" aria-label={tab ? LABEL[tab] : 'Reading'}>
        {!tab ? (!error && <Skeleton shape="rows" label="Reading harness records…" />) : tab === 'tasks'
          ? <TasksView projectId={projectId} embedded selected={picked.tasks ?? null} onSelected={select('tasks')}
              onSession={desk.toSession} />
          : !data ? (!error && <Skeleton shape="rows" label="Reading harness records…" />)
            : tab === 'specs' ? <SpecsTab ws={data} desk={desk} selected={picked.specs ?? null} onSelect={select('specs')} onChanged={reload} />
              : tab === 'decisions' ? <DecisionsTab ws={data} desk={desk} selected={picked.decisions ?? null} onSelect={select('decisions')} />
                : tab === 'handoffs' ? <HandoffsTab ws={data} desk={desk} selected={picked.handoffs ?? null} onSelect={select('handoffs')} onChanged={reload} />
                  : tab === 'lessons' ? <LessonsTab ws={data} desk={desk} selected={picked.lessons ?? null} onSelect={select('lessons')} />
                    : <MoreTab ws={data} desk={desk} selected={picked.more ?? null} onSelect={select('more')} />}
      </div>
      {study.dialog}
    </div>
  );
}
