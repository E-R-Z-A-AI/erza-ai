import { Network } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GraphMapCard, GraphMapFindResponse, GraphMapNode, GraphMapOverview, GraphMapResponse } from '../../../../contracts/graph-map.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button, cx, Details, EmptyState, Notice, SearchInput, When } from '../../shared/ui.tsx';
import { ProjectFolder } from '../projects/index.ts';
import { MapCard } from './MapCard.tsx';
import { MapConnections } from './MapConnections.tsx';
import { MapDetail } from './MapDetail.tsx';
import { NARROW } from './model.ts';

const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => { const m = window.matchMedia(NARROW); const on = () => setNarrow(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, []);
  return narrow;
};

const membersOf = (c: GraphMapCard): string[] => [c.projectId, ...c.parts.map((p) => p.id), ...c.copies.map((x) => x.id)];

export function ProjectMap({ onGo }: { onGo: (view: string, projectId?: string | null) => void }) {
  const map = useResource<GraphMapOverview>('/api/graph/map');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ id: string; nodes: GraphMapNode[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showLibs, setShowLibs] = useState(false);
  const [lib, setLib] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [found, setFound] = useState<ReadonlySet<string>>(new Set());
  const narrow = useNarrow();
  const data = map.data;
  const q = query.trim().toLowerCase();

  const cards = useMemo(() => new Map((data?.groups ?? []).flatMap((g) => g.cards).map((c) => [c.id, c])), [data]);
  const linksOf = useCallback((id: string) => (data?.links ?? []).filter((l) => l.a === id || l.b === id).map((link) => ({ link, other: cards.get(link.a === id ? link.b : link.a)! })).filter((x) => x.other), [data, cards]);

  useEffect(() => {
    if (!q) { setFound(new Set()); return; }
    let live = true;
    const timer = setTimeout(() => {
      void api<GraphMapFindResponse>(`/api/graph/map/find?q=${encodeURIComponent(q)}`).then((r) => { if (live) setFound(new Set(r.projectIds)); }).catch(() => { if (live) setFound(new Set()); });
    }, settings.searchDebounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);

  const select = useCallback(async (id: string | null) => {
    setSelected(id);
    setDetail(null);
    const card = id ? cards.get(id) : null;
    if (!card) return;
    try {
      const rows = await Promise.all([card.projectId, ...card.parts.map((p) => p.id)].map((pid) => api<GraphMapResponse>(`/api/graph/map/project/${encodeURIComponent(pid)}`)));
      setFailed(null);
      setDetail({ id: card.id, nodes: rows.flatMap((r) => r.nodes) });
    } catch (e) { setFailed((e as Error).message); }
  }, [cards]);
  const changed = useCallback(() => { setFixing(null); setRemoving(null); setSelected(null); void map.reload(); }, [map]);
  const remove = useCallback(async (c: GraphMapCard) => {
    try { await api(`/api/projects/${encodeURIComponent(c.projectId)}`, { method: 'DELETE' }); changed(); } catch (e) { setFailed((e as Error).message); }
  }, [changed]);
  const open = useCallback((c: GraphMapCard) => onGo('overview', c.projectId), [onGo]);

  if (map.error && !data) return <Notice tone="bad" title="The map did not load" onRetry={() => void map.reload()}>{map.error}</Notice>;
  if (!data) return <div className="h-40 animate-pulse rounded-panel bg-sunk" role="status" aria-label="Loading the map" />;
  if (!data.enabled) return (
    <EmptyState icon={Network} title="The map is off">
      ERZA builds it from your project files. Turn on the project map in Settings, then restart ERZA.
      <Details className="mt-2 border-0 pt-0">
        <p className="text-meta text-muted">Setting: <code>ACC_GRAPH=1</code> in Settings › Advanced or your startup environment.</p>
      </Details>
    </EmptyState>
  );
  if (!cards.size || !data.extractedAt) return <EmptyState icon={Network} title="Nothing to draw yet">{cards.size ? 'ERZA is still reading your project files. Check again in a minute.' : 'Add a project and it appears here, grouped with the projects of the same stack.'}</EmptyState>;

  const libCards = lib ? new Set(data.libraries.find((l) => l.label === lib)?.cards) : null;
  const named = (c: GraphMapCard) => c.name.toLowerCase().includes(q) || c.parts.some((p) => p.name.toLowerCase().includes(q)) || membersOf(c).some((id) => found.has(id));
  const dim = (c: GraphMapCard) => (q !== '' && !named(c)) || (libCards !== null && !libCards.has(c.id));
  const sel = selected ? cards.get(selected) ?? null : null;
  const related = new Set(sel ? linksOf(sel.id).map((x) => x.other.id) : []);
  const panel = sel && <MapDetail card={sel} nodes={detail?.id === sel.id ? detail.nodes : null} links={linksOf(sel.id)} onClose={() => void select(null)} onOpen={() => open(sel)} onSelect={(id) => void select(id)} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={query} onChange={setQuery} placeholder="Find a project, library or setting" label="Find on the map" />
        {data.libraries.length > 0 && (
          <button type="button" aria-pressed={showLibs} onClick={() => { setShowLibs(!showLibs); if (showLibs) setLib(null); }}
            className={cx('h-8 rounded-full border px-3 text-note font-medium transition-colors', showLibs ? 'border-live bg-raised text-ink' : 'border-rule-strong bg-paper text-ink hover:bg-raised')}>Shared libraries</button>
        )}
      </div>
      {showLibs && (
        <section aria-label="Shared libraries" className="space-y-1.5">
          <p className="text-note text-muted">Libraries used by two or more independent projects. Pick one to see which.</p>
          <ul className="flex flex-wrap gap-1.5">
            {data.libraries.map((l) => (
              <li key={l.label}>
                <button type="button" aria-pressed={lib === l.label} onClick={() => setLib(lib === l.label ? null : l.label)}
                  className={cx('inline-flex items-center gap-1.5 rounded-box border px-2 py-0.5 text-note', lib === l.label ? 'border-live bg-raised' : 'border-rule bg-paper hover:bg-raised')}>
                  <span dir="auto">{l.label}</span><span className="tabular-nums text-muted">{l.cards.length}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {failed && <Notice tone="bad" title="That project could not be opened on the map">{failed}</Notice>}
      <div className={cx('grid gap-5', sel && !narrow && 'lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start')}>
        <div className="space-y-6">
          {data.groups.map((g) => (
            <section key={g.family} aria-label={g.family} className="space-y-2">
              <h2 className="text-item font-semibold">{g.family} <span className="font-normal tabular-nums text-muted">{g.cards.length}</span></h2>
              <ul className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
                {g.cards.map((c) => (
                  <li key={c.id} className={cx('min-w-0', narrow && sel?.id === c.id && 'col-span-full')}>
                    <MapCard card={c} selected={sel?.id === c.id} related={related.has(c.id)} dim={dim(c)} links={linksOf(c.id).length} onSelect={() => void select(sel?.id === c.id ? null : c.id)} onOpen={() => open(c)} onFix={() => setFixing(c.id)} onRemove={() => setRemoving(c.id)} />
                    {fixing === c.id && <div className="mt-2 rounded-panel surface p-3"><ProjectFolder projectId={c.projectId} name={c.name} path={c.path} onSaved={changed} onCancel={() => setFixing(null)} /></div>}
                    {removing === c.id && <div className="mt-2"><Notice tone="warn" title={`Remove ${c.name} from ERZA?`} action={<div className="flex gap-2"><Button tone="danger" onClick={() => void remove(c)}>Remove</Button><Button tone="quiet" onClick={() => setRemoving(null)}>Keep</Button></div>}>Only removes it from ERZA. Nothing on disk is touched.</Notice></div>}
                    {narrow && sel?.id === c.id && <div className="mt-2">{panel}</div>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <MapConnections links={data.links} cards={cards} onSelect={(id) => void select(id)} />
        </div>
        {!narrow && sel && <aside className="sticky top-3 max-h-[calc(100vh-2rem)] overflow-auto">{panel}</aside>}
      </div>
      <p className="text-note text-muted">
        Built from your project files, updated <When at={data.extractedAt} />. {data.counts.registered} added folders make {data.counts.projects} projects: a project inside another folder counts as a part of it, and a copy of one is not counted again.
        {data.truncated.projects && ' Some projects are left off to keep the map readable.'}
        {data.truncated.shared && ' Only the most shared libraries are listed.'}
      </p>
    </div>
  );
}
