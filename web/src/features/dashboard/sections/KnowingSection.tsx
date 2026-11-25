import { ArrowRight, DatabaseZap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DashboardKnowledge, KnowledgeQueueState } from '../../../../../contracts/api.ts';
import { api } from '../../../shared/api.ts';
import { settings } from '../../../shared/settings.ts';
import { STATUS, type StateLook } from '../../../shared/status.ts';
import { Bidi, Button, Notice, ProjectMark, StateText, When } from '../../../shared/ui.tsx';
import { compact, whole } from '../../../shared/charts/format.ts';
import { RankedBars } from '../../../shared/charts/RankedBars.tsx';
import { MiniBars } from '../../../shared/charts/MiniBars.tsx';
import { RANGE_SPAN } from '../model.ts';
import { Section, Sheet } from '../Section.tsx';
import type { SectionProps } from './props.ts';

const look = (k: DashboardKnowledge): StateLook => !k.indexedAt ? { ...STATUS['not-tested'], label: 'Not indexed' }
  : !k.passages ? { ...STATUS['not-configured'], label: 'Nothing to search' }
  : !k.semantic ? { ...STATUS['not-configured'], label: 'Words only' }
  : k.semantic.coveragePct >= 100 ? { ...STATUS.verified, label: 'Searchable' } : { ...STATUS.warning, label: 'Partly searchable' };

export function KnowingSection({ a, onGo, onIndexed }: SectionProps & { onIndexed: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unindexed = a.knowledge.filter((k) => !k.indexedAt);
  const [queue, setQueue] = useState<KnowledgeQueueState | null>(null);
  const waiting = queue ? queue.waiting.length + (queue.running ? 1 : 0) : 0;
  const indexAll = async () => {
    setBusy(true); setError(null);
    try { setQueue(await api<KnowledgeQueueState>('/api/knowledge/queue', { method: 'POST', body: { projectIds: unindexed.map((k) => k.projectId) } })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      api<KnowledgeQueueState>('/api/knowledge/queue').then(async (q) => { setQueue(q); await onIndexed(); }).catch(() => setQueue(null));
    }, settings.operationPollMs);
    return () => clearInterval(timer);
  }, [waiting, onIndexed]);
  const { memory: m, skills: s } = a;
  const added = m.added.reduce((n, v) => n + v, 0);
  const opened = s.opened.length;

  return (
    <Section id="dash-knowing" title="What ERZA knows" lead="Whether each project's search index is current, what memory holds, and which skills agents actually opened.">
      <Sheet>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-body font-semibold text-ink">Knowledge index</h3>
              {waiting > 0 ? <span role="status" className="text-meta text-muted">Indexing one at a time: {waiting} left</span>
                : unindexed.length > 0 && <Button icon={DatabaseZap} busy={busy} onClick={() => void indexAll()}>Index {unindexed.length === 1 ? 'it' : `all ${unindexed.length}`}</Button>}
            </div>
            {a.knowledge.length === 0 ? <p className="text-body text-muted">No project yet.</p> : (
              <ul className="divide-y divide-rule">
                {a.knowledge.map((k) => (
                  <li key={k.projectId}>
                    <button type="button" onClick={() => onGo('knowledge', k.projectId)} aria-label={`Open the knowledge of ${k.projectName}`}
                      className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 rounded-box px-2 py-2 text-start transition-colors hover:bg-raised sm:grid-cols-[minmax(0,1fr)_9.5rem_7rem_auto]">
                      <ProjectMark id={k.projectId} name={<Bidi className="text-body text-ink">{k.projectName}</Bidi>} />
                      <span className="text-meta max-sm:order-3"><StateText look={look(k)} /></span>
                      <span className="text-meta text-muted max-sm:order-4">{k.indexedAt ? <>indexed <When at={k.indexedAt} /></> : 'never indexed'}</span>
                      <span className="text-meta text-muted tabular-nums max-sm:hidden">{k.indexedAt ? `${compact(k.files)} files${k.semantic ? ` · ${k.semantic.coveragePct}% by meaning` : ''}` : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {error && <div className="mt-2"><Notice tone="bad" title="Not every project was indexed">{error}</Notice></div>}
          </div>
          <div className="min-w-0 space-y-6 xl:border-s xl:border-rule xl:ps-8">
            <div>
              <h3 className="text-body font-semibold text-ink">Memory</h3>
              <div className="mt-1 flex items-center gap-4">
                <MiniBars values={m.added} label={`Memory entries added ${RANGE_SPAN[a.range]}: ${m.added.join(', ')}`} />
                <p className="text-meta text-muted"><span className="display text-title-lg font-normal text-ink tabular-nums">{whole(m.total)}</span> entries · {whole(added)} added {RANGE_SPAN[a.range]}</p>
              </div>
              {m.waiting > 0 && <button type="button" onClick={() => onGo('inbox')} className="mt-1 inline-flex items-center gap-1 text-meta text-live hover:underline">{whole(m.waiting)} proposed memor{m.waiting === 1 ? 'y waits' : 'ies wait'} for you<ArrowRight aria-hidden className="size-3.5 rtl:-scale-x-100" /></button>}
            </div>
            <div>
              <h3 className="text-body font-semibold text-ink">Skills opened by agents</h3>
              <p className="mb-2 text-meta text-muted">{s.enabled ? <>{whole(opened)} skill{opened === 1 ? '' : 's'} opened {RANGE_SPAN[a.range]}, of {whole(s.enabled)} turned on{a.projectId ? ' here' : ' across projects'}. Opening a skill is reading it, not following it.</> : 'No skill is turned on.'}</p>
              {opened > 0 && <RankedBars label="Skills by chats that opened them" rows={s.opened.map((x) => ({ id: x.name, label: <span className="font-mono text-note">{x.name}</span>, value: x.sessions, shown: `${whole(x.sessions)} session${x.sessions === 1 ? '' : 's'}${x.wentWrong ? `, ${whole(x.wentWrong)} went wrong` : ''}` }))} />}
              {!opened && s.enabled > 0 && <button type="button" onClick={() => onGo('skills', a.projectId ?? undefined)} className="text-meta text-live hover:underline">Review which skills are on</button>}
            </div>
          </div>
        </div>
      </Sheet>
    </Section>
  );
}
