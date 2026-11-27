import { ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { PERMISSION_LAYERS, type LayerView, type ProjectListItem, type ProjectPermissions, type WhyRefused } from '../../../../contracts/api.ts';
import { SearchBar, useSearch } from '../../shared/SearchBar.tsx';
import { Bay, Notice, PageHeader, Pending } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { CARD_OF, LAYER_TITLE } from './copy.ts';
import { LayerCard } from './LayerCard.tsx';
import { matchesClosing, matchesLayer, matchesTest } from './permissionsSearch.ts';
import { TestBox } from './TestBox.tsx';
import { WhyPanel } from './WhyPanel.tsx';

interface Props { project: ProjectListItem; path: string[]; onChanged: () => void }

function Looser({ layers }: { layers: LayerView[] }) {
  const loose = layers.flatMap((l) => l.items.filter((i) => i.loose).map((i) => ({ layer: l.layer, text: i.text, link: i.link })));
  if (!loose.length) return null;
  return (
    <section aria-label="Settings looser than the default" className="rounded-panel border border-warn/40 bg-warn-soft px-4 py-3 text-note">
      <p className="font-medium">{loose.length === 1 ? '1 setting is looser than the default' : `${loose.length} settings are looser than the default`}</p>
      <ul className="mt-1 space-y-0.5">{loose.map((l) => <li key={`${l.layer}${l.text}`}>{l.link ? <a className="inline-flex min-h-[44px] items-center underline" href={l.link}>{l.text}</a> : l.text}</li>)}</ul>
    </section>
  );
}

function Unreadable({ onRetry }: { onRetry: () => void }) {
  return (
    <ol aria-label="Layers a request meets" className="space-y-3">
      {PERMISSION_LAYERS.map((layer, i) => (
        <li key={layer}><section aria-labelledby={`layer-${layer}-h`} className="rounded-panel border border-rule bg-paper px-4 py-3">
          <h2 id={`layer-${layer}-h`} className="text-item font-semibold"><span aria-hidden className="pe-2 tabular-nums">{i + 1}</span>{LAYER_TITLE[layer]}</h2>
          <Notice tone="bad" title="Could not read this layer" onRetry={onRetry}>It is not shown as empty because it is unknown.</Notice>
        </section></li>
      ))}
    </ol>
  );
}

export function PermissionsView({ project, path, onChanged }: Props) {
  const permissions = useResource<ProjectPermissions>(`/api/projects/${project.id}/permissions`);
  const whyKey = path[0] === 'why' ? path[1] ?? '' : '';
  const [sessionId, approvalId] = useMemo(() => { const at = whyKey.lastIndexOf('.'); return at < 0 ? ['', ''] : [decodeURIComponent(whyKey.slice(0, at)), decodeURIComponent(whyKey.slice(at + 1))]; }, [whyKey]);
  const why = useResource<WhyRefused>(sessionId && approvalId ? `/api/projects/${project.id}/permissions/why?session=${encodeURIComponent(sessionId)}&approval=${encodeURIComponent(approvalId)}` : null);
  const opened = path[0] === 'layer' ? path[1] : null;
  const { query, setQuery, words } = useSearch();
  const changed = () => { onChanged(); void permissions.reload(); };
  const decider = why.data ? CARD_OF[why.data.ref.layer] : null;
  const mark = why.data ? why.data.ref.ruleId ?? why.data.ref.tier ?? null : null;

  return (
    <div className="space-y-4">
        <PageHeader title="Permissions" sub="Everything that can stop an agent in this project, in the order a request meets it. The first layer that decides wins, and a refusal always beats an allow." />
        {permissions.data && <Looser layers={permissions.data.layers} />}
        {whyKey && (why.data ? <WhyPanel why={why.data} projectId={project.id} /> : <Pending error={why.error} failed="Could not find that decision" onRetry={() => void why.reload()} label="Reading the decision…" rows={1} shape="rows" />)}
        <SearchBar value={query} onChange={setQuery} placeholder="Search these settings by name or what they do" label="Search permissions" />
        <div hidden={!matchesTest(words)}><TestBox projectId={project.id} /></div>
        {permissions.data ? (
          <>
            {!!words && !matchesTest(words) && !matchesClosing(permissions.data.closing, words) && !permissions.data.layers.some((l) => matchesLayer(l, words)) && <Bay title="Search results" count={0} empty="No setting matches. Try fewer words.">{null}</Bay>}
            <ol aria-label="Layers a request meets" className="space-y-3">
              {permissions.data.layers.map((view) => <LayerCard key={view.layer} view={view} project={project} onChanged={changed} decided={decider === view.layer} mark={decider === view.layer ? mark : null} open={opened === view.layer} hidden={!matchesLayer(view, words)} />)}
            </ol>
            <section hidden={!matchesClosing(permissions.data.closing, words)} aria-labelledby="closing-h" className="rounded-panel border border-rule bg-sunk px-4 py-3">
              <h2 id="closing-h" className="flex items-center gap-2 text-item font-semibold"><ShieldCheck aria-hidden className="size-4 text-faint" />When nobody is there</h2>
              <p className="mt-1 text-note text-muted">{permissions.data.closing.summary}</p>
              <ul className="mt-2 space-y-1 text-note">{permissions.data.closing.items.map((i) => <li key={i.text}>{i.link ? <a className="inline-flex min-h-[44px] items-center underline" href={i.link}>{i.text}</a> : i.text}</li>)}</ul>
            </section>
          </>
        ) : permissions.error ? <Unreadable onRetry={() => void permissions.reload()} /> : <Pending error={null} failed="" onRetry={() => undefined} label="Reading the layers…" shape="rows" rows={6} />}
    </div>
  );
}
