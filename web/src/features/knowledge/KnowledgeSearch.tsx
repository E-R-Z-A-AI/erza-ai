import { Loader2, MapPin, Search } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { FileResponse, KnowledgeHit, KnowledgeIndexState, KnowledgeSearchResponse, KnowledgeStrategyState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { attachTarget, focusNext } from '../../shared/draft.ts';
import { Bidi, Button, DetailPanel, Notice, Panel, SearchInput, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { attachSources } from './attach.ts';
import { FileBody } from './FileBody.tsx';
import { IndexStatus } from './IndexStatus.tsx';
import { hitKey, SearchResults } from './SearchResults.tsx';
import { StrategyChoice } from './StrategyChoice.tsx';

function Preview({ hit, file, error, onClose }: { hit: KnowledgeHit; file: FileResponse | null; error: string | null; onClose: () => void }) {
  return (
    <DetailPanel label={`File ${hit.path}`} anchor={hitKey(hit)} onClose={onClose}>
      <div className="space-y-1.5 pe-8">
        <h2 className="text-title-lg font-semibold break-words"><Bidi>{hit.path.split('/').pop()}</Bidi></h2>
        <div dir="auto" className="bidi font-mono text-meta break-all text-faint">{hit.path}</div>
        {hit.location && <div className="inline-flex items-center gap-1 text-meta text-muted"><MapPin aria-hidden className="size-3" />The passage is at <Bidi>{hit.location}</Bidi></div>}
      </div>
      <FileBody file={file} error={error} />
    </DetailPanel>
  );
}

// Searches the words inside a project's own documents: text, Word, Excel, PowerPoint and PDF, in Arabic, English or both.
export function KnowledgeSearch({ projectId, onGo, ask }: { projectId: string; onGo: (view: string, projectId?: string | null) => void; ask?: { q: string; n: number } | null }) {
  const index = useResource<KnowledgeIndexState>(`/api/projects/${projectId}/knowledge/index`);
  const strategy = useResource<KnowledgeStrategyState>(`/api/projects/${projectId}/knowledge/strategy`);
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<KnowledgeSearchResponse | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'search' | 'reindex' | null>(null);
  const [preview, setPreview] = useState<{ hit: KnowledgeHit; file: FileResponse | null; error: string | null } | null>(null);
  const latest = useRef(0);
  const opening = useRef(0);
  const state = answer?.index ?? index.data;

  // Only the answer to the latest question is shown, however the replies arrive.
  const run = async (kind: 'search' | 'reindex', ask: () => Promise<void>) => {
    const ticket = ++latest.current;
    setBusy(kind);
    setError(null);
    try { await ask(); } catch (e) { if (ticket === latest.current) setError((e as Error).message); } finally { if (ticket === latest.current) setBusy(null); }
  };
  const find = (q: string) => {
    if (!q) return;
    const ticket = latest.current + 1;
    void run('search', async () => {
      const reply = await api<KnowledgeSearchResponse>(`/api/projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`);
      if (ticket === latest.current) { setAnswer(reply); setPicked(new Set()); setPreview(null); }
    });
  };
  const submit = (e: FormEvent) => { e.preventDefault(); find(query.trim()); };
  // A search asked for from elsewhere on the screen, such as a file picked on the map.
  useEffect(() => {
    if (!ask) return;
    setQuery(ask.q);
    find(ask.q);
  }, [ask?.n]);
  const toggle = (key: string) => setPicked((p) => { const next = new Set(p); if (!next.delete(key)) next.add(key); return next; });
  const target = attachTarget(projectId);
  const attach = () => attachSources(projectId, (answer?.hits ?? []).filter((h) => picked.has(hitKey(h))), onGo);
  const reindex = () => void run('reindex', async () => {
    const fresh = await api<KnowledgeIndexState>(`/api/projects/${projectId}/knowledge/reindex`, { method: 'POST' });
    index.replace(fresh);
    setAnswer((a) => (a ? { ...a, index: fresh } : a));
  });
  const open = async (hit: KnowledgeHit) => {
    const ticket = ++opening.current;
    setPreview({ hit, file: null, error: null });
    try {
      const file = await api<FileResponse>(`/api/projects/${projectId}/artifact?path=${encodeURIComponent(hit.path)}`);
      if (ticket === opening.current) setPreview({ hit, file, error: null });
    } catch (e) { if (ticket === opening.current) setPreview({ hit, file: null, error: (e as Error).message }); }
  };
  const firstRead = busy === 'search' && !state?.indexedAt;

  return (
    <div className={cx('grid gap-5', preview && 'xl:grid-cols-[minmax(0,1fr)_minmax(24rem,0.8fr)]')}>
      <Panel label="Search the project's documents" className="min-w-0">
        <div className="space-y-2 px-4 pt-4 pb-2">
          <form role="search" onSubmit={submit} className="flex flex-wrap items-center gap-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Words from the documents, in Arabic or English" label="Search the project's documents" />
            {strategy.data && <StrategyChoice projectId={projectId} state={strategy.data} onChanged={strategy.replace} />}
            <Button type="submit" tone="primary" icon={Search} busy={busy === 'search'} disabled={!query.trim()}>Search</Button>
          </form>
          {state && <IndexStatus state={state} busy={busy === 'reindex'} onReindex={reindex} onModels={() => { focusNext('models', 'services'); onGo('models'); }} />}
          {!state && index.error && <Notice tone="bad" title="Could not read the index state">{index.error}</Notice>}
        </div>
        {error && <div className="px-4 pb-3"><Notice tone="bad" title="Search failed">{error}</Notice></div>}
        {firstRead && (
          <div role="status" className="flex items-center gap-2 border-t border-rule px-4 py-3 text-body text-muted">
            <Loader2 aria-hidden className="size-4 animate-spin" />Reading the project's documents for the first time; large folders take a minute.
          </div>
        )}
        {answer && (
          <section aria-live="polite" aria-label="Results" className="border-t border-rule">
            <SearchResults answer={answer} picked={picked} onPick={toggle} onAttach={attach} toConversation={target !== null} onOpen={(h) => void open(h)} opened={preview ? hitKey(preview.hit) : null} onModels={() => { focusNext('models', 'services'); onGo('models'); }} />
          </section>
        )}
      </Panel>
      {preview && <Preview hit={preview.hit} file={preview.file} error={preview.error} onClose={() => { opening.current++; setPreview(null); }} />}
    </div>
  );
}
