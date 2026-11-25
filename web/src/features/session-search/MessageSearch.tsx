import { useState } from 'react';
import type { SessionSearchHit, SessionSpeaker } from '../../../../contracts/api.ts';
import { landOnMessage } from '../../shared/draft.ts';
import { Marked } from '../../shared/Marked.tsx';
import { Bidi, Filter, Notice, When } from '../../shared/ui.tsx';
import { useMessageSearch } from './useMessageSearch.ts';

export const speaker = (who: SessionSpeaker) => (who === 'person' ? 'You' : 'Agent');

// The conversation opens at the message, on its project's Sessions screen.
export function openMessage(hit: SessionSearchHit): void {
  landOnMessage(hit, hit.seq);
  window.location.hash = `/sessions/${hit.projectId}`;
}

// What was said in past conversations, beside the title matches of the Sessions list.
export function MessageSearch({ query, projectId }: { query: string; projectId: string }) {
  const [where, setWhere] = useState<'here' | 'all'>('here');
  const [who, setWho] = useState<'' | SessionSpeaker>('');
  const { data, error, loading } = useMessageSearch(query, { projectId: where === 'here' ? projectId : null, who: who || null });
  if (!query.trim()) return null;
  return (
    <section aria-label="Messages" className="space-y-2">
      <h2 className="px-3 text-caption font-semibold text-muted">Messages {data && <span className="font-normal text-faint">{data.total}</span>}</h2>
      <div className="flex gap-2 px-1">
        <Filter label="Said by" value={who} onChange={(v) => setWho(v as '' | SessionSpeaker)} all="Anyone" options={[{ value: 'person', label: 'You' }, { value: 'agent', label: 'Agent' }]} className="min-w-0 flex-1" />
        <Filter label="In" value={where} onChange={(v) => setWhere(v as 'here' | 'all')} all={null} options={[{ value: 'here', label: 'This project' }, { value: 'all', label: 'All projects' }]} className="min-w-0 flex-1" />
      </div>
      {error && <Notice tone="bad" title="Could not search messages">{error}</Notice>}
      {data?.indexing && <p role="status" className="px-3 text-note text-muted">Still indexing past conversations: {data.indexing.done} of {data.indexing.total}. Results so far below.</p>}
      {loading && !data && <p role="status" className="px-3 text-note text-muted">Searching messages…</p>}
      {data && data.hits.length === 0 && !data.indexing && <p role="status" className="px-3 text-note text-muted">No message says “{data.query}”.</p>}
      {data && data.hits.length > 0 && (
        <ul className="space-y-0.5">
          {data.hits.map((h) => (
            <li key={`${h.sessionId}:${h.seq}`}>
              <button type="button" onClick={() => openMessage(h)} className="block w-full rounded-box px-3 py-2 text-start transition-colors hover:bg-raised">
                <Marked text={h.snippet} marks={h.marks} className="line-clamp-3 text-note break-words text-ink" />
                <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-meta text-muted">
                  <span>{speaker(h.who)}</span><span aria-hidden>·</span><Bidi className="max-w-[60%] truncate">{h.title}</Bidi>
                  {h.projectId !== projectId && <><span aria-hidden>·</span><Bidi className="truncate">{h.projectName}</Bidi></>}
                  <span aria-hidden>·</span><When at={h.at} />
                  {!h.complete && <><span aria-hidden>·</span><span className="text-faint">some of the words</span></>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
