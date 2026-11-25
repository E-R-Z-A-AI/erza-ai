import { useState } from 'react';
import { PageHeader, Tabs } from '../../shared/ui.tsx';
import { DocumentsAsk } from '../documents/index.ts';
import { HarnessKnowledge } from './HarnessKnowledge.tsx';
import { KnowledgeSearch } from './KnowledgeSearch.tsx';
import { KnowledgeMap } from './map/KnowledgeMap.tsx';

type KnowledgeTab = 'search' | 'documents' | 'map' | 'harness';

// Each tab stays mounted once opened, so switching keeps its state; a file picked on the map runs a search for it.
export function KnowledgeView({ projectId, general = false, onGo }: { projectId: string; general?: boolean; onGo: (view: string, projectId?: string | null) => void }) {
  const [tab, setTab] = useState<KnowledgeTab>('search');
  const [opened, setOpened] = useState<Set<KnowledgeTab>>(new Set(['search']));
  const [ask, setAsk] = useState<{ q: string; n: number } | null>(null);
  const show = (next: KnowledgeTab) => { setTab(next); setOpened((o) => (o.has(next) ? o : new Set([...o, next]))); };
  const tabs: { value: KnowledgeTab; label: string }[] = [
    { value: 'search', label: 'Search' },
    { value: 'documents', label: 'Ask documents' },
    { value: 'map', label: 'Map' },
    ...(general ? [] : [{ value: 'harness' as const, label: 'Harness files' }]),
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge" sub="Search this project's own documents: notes, tables, Word, Excel, PowerPoint and PDF files. Each answer names its file and where in it." />
      <Tabs label="Knowledge" value={tab} onChange={show} tabs={tabs} />
      <div hidden={tab !== 'search'}><KnowledgeSearch projectId={projectId} onGo={onGo} ask={ask} /></div>
      {opened.has('documents') && <div hidden={tab !== 'documents'}><DocumentsAsk projectId={projectId} /></div>}
      {opened.has('map') && <div hidden={tab !== 'map'}><KnowledgeMap projectId={projectId} onGo={onGo} onSearch={(q) => { setAsk((a) => ({ q, n: (a?.n ?? 0) + 1 })); show('search'); }} /></div>}
      {opened.has('harness') && <div hidden={tab !== 'harness'}><HarnessKnowledge projectId={projectId} /></div>}
    </div>
  );
}
