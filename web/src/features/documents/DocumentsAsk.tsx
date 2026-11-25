import { MessageSquareQuote, RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DocumentHit, DocumentsAnswerResponse, DocumentsSearchResponse, DocumentsState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, Notice, PathText, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { whileVisible } from '../../shared/visible.ts';

const where = (h: Pick<DocumentHit, 'page' | 'pageTo' | 'section'>) => [h.page ? (h.pageTo && h.pageTo !== h.page ? `pages ${h.page}–${h.pageTo}` : `page ${h.page}`) : null, h.section || null].filter(Boolean).join(' · ');

function Hits({ hits, cited }: { hits: DocumentHit[]; cited: Set<number> }) {
  return (
    <ol className="divide-y divide-rule overflow-hidden surface rounded-panel">
      {hits.map((h, i) => (
        <li key={`${h.path}:${i}`} id={`doc-hit-${i + 1}`} className={cx('space-y-1 px-3 py-2', cited.has(i + 1) && 'bg-live-soft')}>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-meta font-semibold text-faint tabular-nums">[{i + 1}]</span>
            <PathText path={h.path} />
            <span className="text-meta text-muted"><Bidi>{where(h)}</Bidi></span>
          </div>
          <Bidi as="p" className="line-clamp-4 text-note break-words text-ink">{h.text}</Bidi>
        </li>
      ))}
    </ol>
  );
}

// The project's documents, found by words and meaning together (re-ordered by a cross-encoder where it is on); an answer
// names the file and page or section of every passage it uses.
export function DocumentsAsk({ projectId }: { projectId: string }) {
  const state = useResource<DocumentsState>(`/api/projects/${projectId}/documents`);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<'find' | 'ask' | 'index' | null>(null);
  const [found, setFound] = useState<DocumentsSearchResponse | null>(null);
  const [answer, setAnswer] = useState<DocumentsAnswerResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (how: 'find' | 'ask') => {
    if (!q.trim()) return;
    setBusy(how); setError(null);
    try {
      if (how === 'find') { setAnswer(null); setFound(await api<DocumentsSearchResponse>('/api/documents/search', { method: 'POST', body: { projectId, query: q } })); }
      else { setFound(null); setAnswer(await api<DocumentsAnswerResponse>('/api/documents/ask', { method: 'POST', body: { projectId, question: q } })); }
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const reindex = async () => {
    setBusy('index');
    try { await api(`/api/projects/${projectId}/documents/reindex`, { method: 'POST' }); await state.reload(); } finally { setBusy(null); }
  };
  const s = state.data;
  // A read runs in the background; the count and the time only move if the page asks again.
  const { reload } = state;
  useEffect(() => {
    if (!s?.running) return;
    return whileVisible(() => { void reload(); }, settings.operationPollMs);
  }, [s?.running, reload]);
  // Before the first read there is no index: a question would only wait and find nothing.
  const unread = !s?.indexedAt;
  const problems = [...(found?.problems ?? []), ...(answer?.problems ?? [])];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-meta text-muted">
        <span>{s ? <>{s.files} document{s.files === 1 ? '' : 's'}, {s.chunks} passages{s.indexedAt ? <>, read <When at={s.indexedAt} /></> : ', not read yet'}{s.running ? ', reading now…' : ''}</> : 'Reading the index…'}</span>
        <Button icon={RefreshCw} busy={busy === 'index' || s?.running} onClick={() => void reindex()}>{s?.indexedAt ? 'Read again' : 'Read the documents'}</Button>
      </div>
      {s?.problem && <Notice tone="warn" title="Some documents cannot be read">{s.problem}</Notice>}
      {s && s.skipped.length > 0 && <Notice tone="warn" title={`${s.skipped.length} document(s) left out`}><ul className="list-disc ps-4">{s.skipped.slice(0, 8).map((k) => <li key={k.path}><Bidi>{k.path}: {k.reason}</Bidi></li>)}</ul></Notice>}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run('ask'); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} dir="auto" aria-label="Question about the documents" placeholder="Ask about your documents, in Arabic or English" className={cx('bidi min-w-0 flex-1', INPUT)} />
        <Button type="submit" tone="primary" icon={MessageSquareQuote} busy={busy === 'ask'} disabled={!q.trim() || unread}>Answer</Button>
        <Button type="button" icon={Search} busy={busy === 'find'} disabled={!q.trim() || unread} onClick={() => void run('find')}>Passages only</Button>
      </form>
      {s && unread && !s.running && <p className="text-meta text-muted">Read the documents once before asking; after that, only files that change are read again.</p>}
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {problems.length > 0 && <Notice tone="warn" title="Partly answered">{problems.join(' ')}</Notice>}
      {answer?.answer && (
        <div className="space-y-1 surface rounded-panel p-4">
          <Bidi as="p" className="text-read whitespace-pre-wrap">{answer.answer}</Bidi>
          <p className="text-meta text-faint">Written by {answer.model} from the passages below; every [n] is one of them.{answer.citations.length ? ` Cites ${answer.citations.map((c) => `${c.path}${c.page ? ` p. ${c.page}` : c.section ? ` (${c.section})` : ''}`).join('; ')}.` : ' It cites none of them.'}</p>
        </div>
      )}
      {(found?.hits.length || answer?.hits.length) ? <Hits hits={found?.hits ?? answer!.hits} cited={new Set(answer?.citations.map((c) => c.n) ?? [])} /> : null}
      {(found || answer) && !(found?.hits.length || answer?.hits.length) && <p className="text-body text-muted">No passage matched.</p>}
      {found && <p className="text-meta text-faint">Found by {[found.how.words && 'words', found.how.meaning && 'meaning'].filter(Boolean).join(' and ') || 'nothing'}{found.how.reranked ? ', re-ordered by the cross-encoder' : ''}.</p>}
    </div>
  );
}
