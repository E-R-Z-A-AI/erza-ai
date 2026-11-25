import { useRef, useState, type ReactNode } from 'react';
import type { ModelCategory, ModelsResponse, ProjectsResponse, ProvidersResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { takeFocus } from '../../shared/draft.ts';
import { bytes, duration } from '../../shared/format.ts';
import { Notice, PageHeader, Tabs } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { CatalogSection } from './CatalogSection.tsx';
import { RoutingSection } from '../routing/index.ts';
import { DownloadModel } from './DownloadModel.tsx';
import { ModelCard } from './ModelCard.tsx';
import { ProvidersSection } from './ProvidersSection.tsx';
import { QuickSetup } from './QuickSetup.tsx';

const TABS = [{ value: 'agents', label: 'Agents' }, { value: 'services', label: 'Model services' }, { value: 'routing', label: 'Routing' }, { value: 'catalog', label: 'Catalog' }] as const;
type Tab = (typeof TABS)[number]['value'];
const isTab = (v: string | undefined): v is Tab => TABS.some((t) => t.value === v);

// The agents work is handed to, then the model services other features call on: where each runs, whether data leaves the computer, and what it cost today.
// agents: the agents section, composed by the app because agents already depend on this feature's pickers.
// tab: the one the address asks for (#/models/<project>/<tab>); onTab keeps the choice in the address.
export function ModelsView({ agents, tab: asked, onTab }: { agents: (onDownload: () => void) => ReactNode; tab?: string; onTab: (tab: string) => void }) {
  const download = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>(() => { const next = asked ?? takeFocus('models') ?? undefined; return isTab(next) ? next : 'agents'; });
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) { setSeen(asked); if (isTab(asked)) setTab(asked); }
  const { data, error, replace, reload } = useResource<ModelsResponse>('/api/models');
  const providers = useResource<ProvidersResponse>('/api/providers');
  const projects = useResource<ProjectsResponse>('/api/projects');
  const show = (next: Tab) => { setTab(next); onTab(next); };
  const use = async (category: ModelCategory, providerId: string) => {
    replace(await api<ModelsResponse>(`/api/models/${category}`, { method: 'PUT', body: { providerId } }));
    await providers.reload();
  };
  if (!data) return error ? <Notice tone="bad" title="Model services did not load">{error}</Notice> : null;
  const { limits } = data;
  return (
    <div className="space-y-6">
      <PageHeader title="Models"
        sub={<>The agents your work goes to, and the AI models behind search, recordings, scans and quick questions.<br />One on this computer keeps your data here; one online waits for your OK before anything is sent.</>} />
      <Tabs label="Models sections" value={tab} onChange={show} tabs={[...TABS]} wrap />
      {error && <Notice tone="bad" title="Could not refresh">{error}</Notice>}
      {providers.error && <Notice tone="bad" title="Model services did not load">{providers.error}</Notice>}
      {tab === 'agents' && agents(() => { show('services'); requestAnimationFrame(() => download.current?.scrollIntoView({ block: 'start' })); })}
      {tab === 'services' && <>
        <QuickSetup open={data.categories.every((c) => !c.ready)} onApplied={() => { void reload(); void providers.reload(); }} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {data.categories.map((view) => <ModelCard key={view.category} view={view} providers={providers.data?.providers ?? []} onChange={(next) => { replace(next); void providers.reload(); }} />)}
        </div>
        {providers.data && <ProvidersSection data={providers.data} categories={data.categories} onUse={use} onChange={(next) => { providers.replace(next); void reload(); }} />}
        <div ref={download} className="scroll-mt-4">{providers.data && <DownloadModel data={providers.data} onChange={(next) => { if (next) providers.replace(next); else void providers.reload(); }} />}</div>
        <p className="text-meta text-faint">Each call: up to {bytes(limits.maxFileBytes)} and {duration(limits.timeoutMs)}, {limits.maxConcurrent} at once, {limits.callsPerDay} a day per service. Noted in Activity without its content.</p>
      </>}
      {tab === 'routing' && <RoutingSection projectId={projects.data?.projects[0]?.id ?? null} />}
      {tab === 'catalog' && <CatalogSection />}
    </div>
  );
}
