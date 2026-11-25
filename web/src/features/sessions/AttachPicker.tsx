import { BookOpen, Check, Loader2, Paperclip } from 'lucide-react';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import type { ArtifactsResponse, KnowledgeSearchResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { attachTo } from '../../shared/draft.ts';
import { when } from '../../shared/format.ts';
import { isPersonalSpace } from '../../shared/personalSpace.ts';
import { settings } from '../../shared/settings.ts';
import { PathText, Popover, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { recentOrder } from './attachOrder.ts';
import type { Sources } from './useSources.ts';

interface Row { path: string; at: string; mine: boolean }

// Picks project files for the next message without leaving the conversation: recent files first, then search.
export function AttachPicker({ id, projectId, sessionId, sources, onGo, onClose }: {
  id: string; projectId: string; sessionId: string | null; sources: Sources; onGo?: (view: string) => void; onClose: () => void;
}) {
  const list = useId();
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ q: string; rows: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const recent = useResource<ArtifactsResponse>(opened ? `/api/projects/${projectId}/artifacts?sort=recent` : null);
  const q = query.trim();

  useEffect(() => {
    if (!q) { setFound(null); setError(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      api<KnowledgeSearchResponse>(`/api/projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`)
        .then((r) => { if (live) { setFound({ q, rows: [...new Map(r.hits.map((h) => [h.path, { path: h.path, at: h.modifiedAt, mine: h.origin.session?.id === sessionId }])).values()] }); setError(null); } })
        .catch((e: Error) => { if (live) setError(e.message); });
    }, settings.searchDebounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [projectId, q, sessionId]);

  const fresh = (recent.data?.artifacts ?? []).map((a) => ({ path: a.path, at: a.modifiedAt, mine: sessionId !== null && a.origin.session?.id === sessionId }));
  // Results of an earlier query are not shown: picking one while the new search runs would attach the wrong file.
  const rows = (q ? (found?.q === q ? found.rows : []) : recentOrder(fresh, settings.attachQuietPaths)).slice(0, settings.attachRowsShown);
  const searching = q !== '' && found?.q !== q && !error;
  const chosen = new Set(sources.list.map((s) => s.path));
  const at = Math.min(active, Math.max(0, rows.length - 1));
  const optionId = (i: number) => `${list}-${i}`;
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(1, rows.length)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[at]) sources.toggle(rows[at].path); }
  };
  useEffect(() => { document.getElementById(optionId(at))?.scrollIntoView({ block: 'nearest' }); }, [at]);

  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" aria-label="Attach files" title="Attach files from this project (or type @)"
        className="inline-flex size-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-sunk hover:text-ink">
        <Paperclip aria-hidden className="size-4" />
      </button>
      <Popover id={id} label="Attach files" onClose={onClose} className="sm:w-[min(30rem,calc(100vw-2rem))]">
        {(close) => (
          <div className="flex flex-col">
            <div className="border-b border-rule p-2">
              <input type="search" role="combobox" aria-expanded aria-controls={list} aria-activedescendant={rows[at] ? optionId(at) : undefined} aria-label="Find a file in this project"
                value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={keys} onFocus={() => setOpened(true)} dir="auto" placeholder="Find a file by its words or name"
                className="bidi h-9 w-full rounded-box bg-sunk px-3 text-body text-ink placeholder:text-faint focus-visible:outline-offset-0" />
            </div>
            <div className="px-3 pt-2 pb-1 text-caption font-semibold text-muted" aria-live="polite">
              {q ? (searching ? <span className="inline-flex items-center gap-1.5"><Loader2 aria-hidden className="size-3.5 animate-spin" />Searching…</span> : `Matching “${q}”`) : sessionId ? 'From this conversation, then recently changed' : 'Recently changed'}
            </div>
            <div role="listbox" id={list} aria-label="Files" aria-multiselectable className="max-h-80 overflow-y-auto px-1.5 pb-1.5">
              {rows.map((r, i) => (
                <div key={r.path} id={optionId(i)} role="option" aria-selected={chosen.has(r.path)} onClick={() => sources.toggle(r.path)} onMouseMove={() => setActive(i)}
                  className={cx('grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-box px-2 py-1.5', i === at && 'bg-raised outline outline-1 -outline-offset-1 outline-rule-strong')}>
                  <span aria-hidden className={cx('grid size-4 place-items-center rounded-cell border', chosen.has(r.path) ? 'border-live bg-live-fill text-on-live' : 'border-rule-strong')}>
                    {chosen.has(r.path) && <Check className="size-3" strokeWidth={3} />}
                  </span>
                  <PathText path={r.path} className="line-clamp-1" />
                  <span className="text-meta whitespace-nowrap text-faint">{chosen.has(r.path) ? 'attached' : r.mine ? 'this conversation' : when(r.at)}</span>
                </div>
              ))}
              {!searching && rows.length === 0 && (
                <p className="px-2 py-3 text-note text-muted">
                  {error ? <span className="text-bad">The search failed: {error}</span> : q ? `No file in this project has “${q}”.` : recent.data ? 'No files in this project yet.' : recent.error ? <span className="text-bad">{recent.error}</span> : 'Loading the recent files…'}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3 border-t border-rule px-3 py-2 text-meta text-muted">
              <span className="flex-1">{chosen.size ? `${chosen.size} attached to the next message` : 'Enter or a click attaches a file and again removes it; the agent opens the files itself.'}</span>
              {onGo && !isPersonalSpace(projectId) && (
                <button type="button" className="inline-flex items-center gap-1.5 font-medium text-live hover:underline" onClick={() => { close(); attachTo(projectId, sessionId); onGo('knowledge'); }}>
                  <BookOpen aria-hidden className="size-3.5" />Browse in Knowledge
                </button>
              )}
            </div>
          </div>
        )}
      </Popover>
    </>
  );
}
