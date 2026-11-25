import { BookmarkPlus, ExternalLink, Plug, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { McpCatalogEntry, McpCatalogResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, Details, Field, INPUT, Notice, SearchInput, StateCell, Strip, cx } from '../../shared/ui.tsx';
import { CurationBadges } from './CurationBadges.tsx';

const REMOTE: StateLook = { ...STATUS.configured, label: 'Online', hint: 'Reached at an address; can be added from here' };
const LOCAL: StateLook = { ...STATUS['not-configured'], label: 'Local program', hint: 'Runs a program on this machine' };
const EMPTY = { name: '', description: '', remoteUrl: '' };

// Server definitions: what could be connected. Listing one installs, starts and trusts nothing.
export function McpCatalog({ onConnect }: { onConnect: (entry: McpCatalogEntry) => void }) {
  const [source, setSource] = useState<McpCatalogEntry['source']>('local');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<McpCatalogResponse | null>(null);
  const [entries, setEntries] = useState<McpCatalogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const ticket = useRef(0);

  const load = useCallback(async (cursor: string | null) => {
    const mine = ++ticket.current;
    setLoading(true); setFailure(null);
    const params = new URLSearchParams({ source, q: query });
    if (cursor) params.set('cursor', cursor);
    try {
      const r = await api<McpCatalogResponse>(`/api/mcp/catalog?${params}`);
      if (mine !== ticket.current) return;
      setPage(r);
      setEntries((held) => (cursor ? [...held, ...r.entries] : r.entries));
    } catch (e) { if (mine === ticket.current) setFailure((e as Error).message); }
    finally { if (mine === ticket.current) setLoading(false); }
  }, [source, query]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(null); }, settings.searchDebounceMs);
    return () => clearTimeout(timer);
  }, [load]);

  const change = async (run: () => Promise<unknown>) => {
    setFailure(null);
    try { await run(); if (source === 'local') await load(null); } catch (e) { setFailure((e as Error).message); }
  };
  const save = (body: Record<string, unknown>) => change(() => api('/api/mcp/catalog', { method: 'POST', body }));

  return (
    <div className="space-y-5">
      <p className="text-body text-muted">Servers you could connect. Listing or saving one installs, starts and trusts nothing.</p>
      <div className="flex flex-wrap items-end gap-2" role="search">
        <div role="radiogroup" aria-label="Catalog source" className="flex h-8 rounded-full bg-sunk p-0.5">
          {([['local', 'Saved here'], ['curated', 'Curated'], ['registry', 'Official registry']] as const).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={source === value} onClick={() => { setEntries([]); setPage(null); setSource(value); }}
              className={cx('rounded-cell px-3 text-body font-medium', source === value ? 'bg-paper text-ink ring-1 ring-rule-strong' : 'text-muted hover:text-ink')}>{label}</button>
          ))}
        </div>
        <SearchInput value={query} onChange={setQuery} placeholder="Search server definitions" label="Search the catalog" />
      </div>
      {failure && <Notice tone="bad" title="Catalog">{failure}</Notice>}
      {page?.error && <Notice tone="warn" title="The registry could not be read">{page.error}</Notice>}

      <Bay title={source === 'local' ? 'Definitions saved here' : source === 'curated' ? 'Well-known servers, checked against their publishers' : 'From the official MCP registry'} count={page?.total ?? entries.length}
        empty={!page ? 'Reading the catalog…' : source === 'local' ? 'Nothing saved yet. Save a definition below, or keep one from the official registry.' : source === 'curated' ? 'No curated server matches this search.' : 'The registry returned no server for this search.'}>
        {entries.map((e) => (
          <Strip key={e.id} label={`Server ${e.title}`} state={<StateCell look={e.remoteUrl ? REMOTE : LOCAL} size="sm" />}
            actions={<>
              {e.remoteUrl && <Button icon={Plug} aria-label={`Connect ${e.title}`} onClick={() => onConnect(e)}>Connect</Button>}
              {e.source !== 'local' && <Button tone="quiet" icon={BookmarkPlus} aria-label={`Save ${e.title}`} onClick={() => void save({ name: e.name, title: e.title, description: e.description, remoteUrl: e.remoteUrl ?? '', homepage: e.homepage ?? '' })}>Save</Button>}
              {e.source === 'local' && <Button tone="quiet" icon={Trash2} aria-label={`Remove ${e.title}`} onClick={() => void change(() => api(`/api/mcp/catalog/${encodeURIComponent(e.id)}`, { method: 'DELETE' }))} />}
            </>}>
            <div className="min-w-0 flex-1 px-3 py-1.5">
              <Bidi as="div" className="text-body font-semibold break-words">{e.title}</Bidi>
              <Bidi className="line-clamp-2 text-note break-words text-muted">{e.description || 'No description.'}</Bidi>
              {e.curation && <CurationBadges curation={e.curation} />}
              <Details className="mt-1 border-0 pt-0">
                <div className="space-y-0.5 text-meta text-muted">
                  <div className="font-mono break-all">{e.name}{e.version ? ` · ${e.version}` : ''}</div>
                  {e.packages.length > 0 && <div className="font-mono break-all">{e.packages.join(', ')}</div>}
                  {e.homepage && <a href={e.homepage} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-live hover:underline"><ExternalLink aria-hidden className="size-3.5" />Homepage</a>}
                  {e.curation && <a href={e.curation.source} target="_blank" rel="noreferrer noopener" className="block text-live hover:underline">Checked against the publisher's documentation</a>}
                </div>
              </Details>
            </div>
            <Field label="Needs" className="sm:w-44">{e.requires.length ? e.requires.join(', ') : 'nothing listed'}</Field>
          </Strip>
        ))}
      </Bay>
      {page?.next && <Button tone="quiet" busy={loading} onClick={() => void load(page.next)}>Show more</Button>}
      <p className="text-note text-muted">A “Local program” cannot be added from here: add it in Claude Code or Codex, and it then shows under Connections.</p>

      {source === 'local' && (
        <form className="space-y-2 rounded-box border border-rule bg-paper p-4" onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) void save(form).then(() => setForm(EMPTY)); }}>
          <h2 className="text-body font-semibold">Save a definition</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-meta font-medium text-faint">Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} dir="auto" className={cx('bidi mt-0.5', INPUT)} /></label>
            <label className="text-meta font-medium text-faint">Address (optional)<input value={form.remoteUrl} onChange={(e) => setForm({ ...form, remoteUrl: e.target.value })} placeholder="https://…" spellCheck={false} className={cx('mt-0.5 font-mono', INPUT)} /></label>
            <label className="text-meta font-medium text-faint sm:col-span-2">Description<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} dir="auto" className={cx('bidi mt-0.5', INPUT)} /></label>
          </div>
          <div className="flex justify-end"><Button type="submit" icon={Plus} disabled={!form.name.trim()}>Save definition</Button></div>
        </form>
      )}
    </div>
  );
}
