import { FileText, MessageSquare, Sparkles, StickyNote } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { EverythingResponse, MemoryResponse, SkillsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { focusNext, readDraft, saveDraft } from '../../shared/draft.ts';
import { when } from '../../shared/format.ts';
import { Marked } from '../../shared/Marked.tsx';
import { settings } from '../../shared/settings.ts';
import { Bidi, EmptyState, PageHeader, SearchInput, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { openMessage, speaker, useMessageSearch } from '../session-search/index.ts';

type Go = (view: string, projectId?: string | null) => void;
const SCOPES = [
  { id: 'all', label: 'All' }, { id: 'messages', label: 'Messages' }, { id: 'files', label: 'Files' }, { id: 'memory', label: 'Memory' }, { id: 'skills', label: 'Skills' },
] as const;
type Scope = (typeof SCOPES)[number]['id'];

// What a slow search is still doing, so an empty section is never mistaken for "nothing found".
function useDebounced(value: string): string {
  const [shown, setShown] = useState(value);
  useEffect(() => { const t = setTimeout(() => setShown(value), settings.searchDebounceMs); return () => clearTimeout(t); }, [value]);
  return shown;
}

function useQueried<T>(path: (q: string) => string, q: string): { data: T | null; busy: boolean } {
  const [state, setState] = useState<{ q: string; data: T | null }>({ q: '', data: null });
  useEffect(() => {
    if (!q) return;
    const abort = new AbortController();
    api<T>(path(q), { signal: abort.signal }).then((data) => setState({ q, data }), () => setState({ q, data: null }));
    return () => abort.abort();
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data: state.q === q ? state.data : null, busy: Boolean(q) && state.q !== q };
}

function Section({ icon: Icon, title, count, busy, children, more }: { icon: typeof FileText; title: string; count: number; busy: boolean; children: ReactNode; more?: () => void }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="flex items-baseline gap-2 text-heading font-semibold"><Icon aria-hidden className="size-4 self-center text-faint" />{title}<span className="text-body font-normal text-faint">{busy ? 'searching…' : count}</span>
        {more && <button type="button" onClick={more} className="ms-auto text-note font-normal text-live hover:underline">Only {title.toLowerCase()}</button>}
      </h2>
      {!busy && count === 0 ? <p className="px-1 text-note text-muted">Nothing here matches.</p> : <ul className="divide-y divide-rule overflow-hidden surface rounded-panel shadow-card">{children}</ul>}
    </section>
  );
}

const Row = ({ onOpen, children }: { onOpen: () => void; children: ReactNode }) => (
  <li><button type="button" onClick={onOpen} className="block w-full space-y-0.5 px-4 py-2.5 text-start transition-colors hover:bg-raised">{children}</button></li>
);

// One place for everything a word can find: what was said, the files, what ERZA remembers, and the skills.
export function SearchView({ onGo }: { onGo: Go }) {
  // Read, not taken: the screen loads lazily and may mount twice; the hand-off is cleared once the person types.
  const [query, setTyped] = useState(() => readDraft('focus:search'));
  const setQuery = (q: string) => { saveDraft('focus:search', ''); setTyped(q); };
  const [scope, setScope] = useState<Scope>('all');
  const q = useDebounced(query.trim());
  const limit = scope === 'all' ? settings.paletteResultsPerKind : settings.searchPageResults;
  const said = useMessageSearch(q, { limit });
  // Searching every project's files holds the bridge for seconds, so it runs only when Files is asked for.
  const files = useQueried<EverythingResponse>((s) => `/api/knowledge/everything?q=${encodeURIComponent(s)}`, scope === 'files' ? q : '');
  const skills = useQueried<SkillsResponse>((s) => `/api/skills?q=${encodeURIComponent(s)}&limit=${limit}`, scope === 'all' || scope === 'skills' ? q : '');
  const memory = useResource<MemoryResponse>('/api/memory').data?.entries ?? [];
  const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const remembered = q ? memory.filter((m) => words.every((w) => m.text.toLocaleLowerCase().includes(w))).slice(0, limit) : [];
  const show = (s: Scope) => scope === 'all' || scope === s;
  const only = (s: Scope) => (scope === 'all' ? () => setScope(s) : undefined);
  const messageHits = said.data?.hits ?? [];
  const fileHits = (files.data?.hits ?? []).slice(0, limit);

  return (
    <div className="space-y-6">
      <PageHeader title="Search" sub="Every conversation, file, memory and skill, across your projects. Ctrl+K finds the same from anywhere." />
      <div className="flex"><SearchInput value={query} onChange={setQuery} placeholder="What are you looking for?" label="Search everything" /></div>
      <div role="tablist" aria-label="Look in" className="flex flex-wrap gap-1.5">
        {SCOPES.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={scope === s.id} onClick={() => setScope(s.id)}
            className={cx('inline-flex h-8 items-center rounded-full border px-3.5 text-body font-medium transition-colors', scope === s.id ? 'border-live/60 bg-live-soft text-ink' : 'border-rule-strong bg-paper text-muted hover:bg-raised hover:text-ink')}>{s.label}</button>
        ))}
      </div>
      {!q ? (
        <EmptyState icon={MessageSquare} title="Type to search everything">A word from a conversation, a file name, something ERZA remembers, or a skill. Each kind is listed apart, newest and closest first.</EmptyState>
      ) : (
        <div className="space-y-6">
          {show('messages') && (
            <Section icon={MessageSquare} title="Messages" count={messageHits.length} busy={said.loading} more={only('messages')}>
              {messageHits.map((m) => (
                <Row key={`${m.sessionId}:${m.seq}`} onOpen={() => openMessage(m)}>
                  <Marked as="p" className="line-clamp-2 text-body text-ink" text={m.snippet} marks={m.marks} />
                  <p className="text-meta text-muted"><Bidi>{m.title}</Bidi> · <Bidi>{m.projectName}</Bidi> · {speaker(m.who)} · {when(m.at)}</p>
                </Row>
              ))}
            </Section>
          )}
          {scope === 'all' && (
            <p className="flex items-center gap-2 text-note text-muted"><FileText aria-hidden className="size-4 text-faint" />Files across every project take a few seconds to search.<button type="button" onClick={() => setScope('files')} className="text-live hover:underline">Search files</button></p>
          )}
          {scope === 'files' && (
            <Section icon={FileText} title="Files" count={fileHits.length} busy={files.busy} more={only('files')}>
              {fileHits.map((h) => (
                <Row key={`${h.projectId}:${h.path}`} onOpen={() => onGo('knowledge', h.projectId)}>
                  <p className="truncate font-mono text-note text-ink"><Bidi path>{h.path}</Bidi></p>
                  <p className="line-clamp-2 text-meta text-muted"><Bidi>{h.projectName}</Bidi> · <Bidi>{h.snippet}</Bidi></p>
                </Row>
              ))}
            </Section>
          )}
          {show('memory') && (
            <Section icon={StickyNote} title="Memory" count={remembered.length} busy={false} more={only('memory')}>
              {remembered.map((m) => (
                <Row key={m.id} onOpen={() => { focusNext('memory', m.id); onGo('memory'); }}>
                  <Bidi as="p" className="line-clamp-2 text-body text-ink">{m.text}</Bidi>
                  <p className="text-meta text-muted">{m.kind}</p>
                </Row>
              ))}
            </Section>
          )}
          {show('skills') && (
            <Section icon={Sparkles} title="Skills" count={skills.data?.skills.length ?? 0} busy={skills.busy} more={only('skills')}>
              {(skills.data?.skills ?? []).map((k) => (
                <Row key={k.id} onOpen={() => { focusNext('skills', k.id); onGo('skills'); }}>
                  <p className="text-body font-medium text-ink"><Bidi>{k.name}</Bidi></p>
                  {k.description && <Bidi as="p" className="line-clamp-1 text-meta text-muted">{k.description}</Bidi>}
                </Row>
              ))}
            </Section>
          )}
        </div>
      )}
    </div>
  );
}
