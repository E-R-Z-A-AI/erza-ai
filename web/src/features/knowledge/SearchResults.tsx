import { Check, ChevronRight, CircleDashed, Eye, GitFork, Hourglass, MapPin, Paperclip, SearchX, Waypoints, Zap } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { KnowledgeHit, KnowledgeSearchResponse } from '../../../../contracts/api.ts';
import { FILE_KINDS, type FileKindId, kindOf } from '../../shared/fileKind.ts';
import { plural } from '../../shared/format.ts';
import { Marked } from '../../shared/Marked.tsx';
import { lookOf, ORIGIN, type StateLook } from '../../shared/status.ts';
import { Bidi, Button, EmptyState, StateText, When, cx } from '../../shared/ui.tsx';
import { meaningShare } from './IndexStatus.tsx';
import { cleanSnippet } from './snippet.ts';
import { STRATEGY } from './StrategyChoice.tsx';

export const hitKey = (h: KnowledgeHit) => `${h.path}:${h.location ?? ''}`;
const MEANING: StateLook = { label: 'Matched by meaning', tone: 'neutral', icon: Waypoints, hint: 'Found because its meaning is close to the search, not by its words' };
const leadLook = (h: KnowledgeHit): StateLook => ({
  label: 'Weaker lead', tone: 'neutral', icon: CircleDashed,
  hint: h.byMeaning ? 'Close in meaning, but below the similarity counted as a confident match' : 'This file holds fewer than half of the words searched for',
});

function Snippet({ hit }: { hit: KnowledgeHit }) {
  const { text, marks } = useMemo(() => cleanSnippet(hit.snippet, hit.marks), [hit]);
  return <Marked as="p" text={text} marks={marks} className="max-w-[80ch] border-s border-rule ps-3 text-body leading-relaxed break-words text-ink" />;
}

function Copies({ paths }: { paths: string[] }) {
  return (
    <details className="group/copies">
      <summary className="inline-flex cursor-pointer items-center gap-1 text-muted select-none hover:text-ink">
        <ChevronRight aria-hidden className="size-3 transition-transform group-open/copies:rotate-90 rtl:-scale-x-100" />
        Same passage in {plural(paths.length, 'other file')}
      </summary>
      <ul className="mt-1 space-y-0.5 ps-4">{paths.map((p) => <li key={p} dir="auto" className="bidi font-mono break-all text-faint">{p}</li>)}</ul>
    </details>
  );
}

function Result({ hit: h, picked, onPick, onOpen, opened, showOrigin }: { hit: KnowledgeHit; picked: boolean; onPick: () => void; onOpen: () => void; opened: boolean; showOrigin: boolean }) {
  const kind = kindOf(h.type);
  const name = h.path.split('/').pop() ?? h.path;
  return (
    <li className={cx('relative space-y-2 px-4 py-3.5', opened && 'bg-live-soft')}>
      {opened && <span aria-hidden className="absolute inset-y-1.5 start-0 w-px bg-live" />}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <kind.icon aria-hidden className="size-4 shrink-0 text-faint" />
        <Bidi className="min-w-0 text-item font-semibold break-words text-ink">{name}</Bidi>
        {h.location && (
          <span className="inline-flex items-center gap-1 rounded-full bg-bubble-hi px-2 py-0.5 text-meta text-muted">
            <MapPin aria-hidden className="size-3" /><span className="sr-only">At </span><Bidi>{h.location}</Bidi>
          </span>
        )}
      </div>
      <div dir="auto" className="bidi -mt-1 font-mono text-meta break-all text-faint">{h.path}</div>
      <Snippet hit={h} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-meta">
        {h.byMeaning && <StateText look={MEANING} />}
        {h.via && <StateText look={{ label: `${h.via.kind === 'imports' ? 'Imported by or imports' : 'Linked with'} ${h.via.from.split('/').pop()}`, tone: 'neutral', icon: GitFork, hint: `Not found by the search itself: reached from ${h.via.from}` }} />}
        {h.partial && <StateText look={leadLook(h)} />}
        {showOrigin && <StateText look={lookOf(ORIGIN, h.origin.kind)} />}
        <When at={h.modifiedAt} className="text-faint tabular-nums" />
        {h.copies && <Copies paths={h.copies} />}
        <span className="ms-auto flex flex-wrap gap-1">
          {h.previewable && <Button tone="quiet" icon={Eye} onClick={onOpen} aria-label={`Open ${h.path}`}>Open</Button>}
          <Button tone={picked ? 'default' : 'quiet'} icon={picked ? Check : Paperclip} onClick={onPick} aria-pressed={picked}
            aria-label={`${picked ? 'Remove' : 'Add'} ${h.path}${h.location ? `, ${h.location}` : ''} ${picked ? 'from' : 'to'} the chat`}>
            {picked ? 'Added' : 'Add to chat'}
          </Button>
        </span>
      </div>
    </li>
  );
}

const pendingText = (p: { done: number; total: number }) => `${p.done} of ${p.total} done. Try again in a moment.`;

function NoResults({ answer, onModels }: { answer: KnowledgeSearchResponse; onModels: () => void }) {
  const share = meaningShare(answer.index);
  if (answer.meaningPending) {
    return <div role="status" className="p-4"><EmptyState icon={Hourglass} title="Still reading this project by meaning">{pendingText(answer.meaningPending)}</EmptyState></div>;
  }
  return (
    <div className="p-4">
      <EmptyState icon={SearchX} title="Nothing found for these words">
        <ul className="mt-1 list-disc space-y-1 ps-5">
          <li>Try fewer words, or the words a document would use; a file needs most of them to rank as a strong match.</li>
          {share === null
            ? <li>Arabic and English are searched separately, with Arabic spelling variants counted as the same. <button type="button" className="text-live underline-offset-2 hover:underline" onClick={onModels}>Search by meaning</button> crosses languages.</li>
            : share < 100 && <li>{100 - share}% of passages are not indexed for meaning yet, so those are found by their words only.</li>}
          <li>Words under three letters match only as whole words.</li>
        </ul>
      </EmptyState>
    </div>
  );
}

export function SearchResults({ answer, picked, onPick, onAttach, toConversation, onOpen, opened, onModels }: {
  answer: KnowledgeSearchResponse; picked: Set<string>; onPick: (key: string) => void; onAttach: () => void; toConversation?: boolean; onOpen: (hit: KnowledgeHit) => void; opened: string | null; onModels: () => void;
}) {
  const [kind, setKind] = useState<FileKindId | ''>('');
  const kinds = useMemo(() => {
    const counts = new Map<FileKindId, number>();
    for (const h of answer.hits) counts.set(kindOf(h.type).id, (counts.get(kindOf(h.type).id) ?? 0) + 1);
    return (Object.keys(FILE_KINDS) as FileKindId[]).filter((k) => counts.has(k)).map((k) => ({ id: k, count: counts.get(k)! }));
  }, [answer]);
  const shown = answer.hits.filter((h) => !kind || kindOf(h.type).id === kind);
  const firstLead = shown.findIndex((h) => h.partial);
  const oneOrigin = answer.hits.length > 1 && answer.hits.every((h) => h.origin.kind === answer.hits[0].origin.kind) ? answer.hits[0].origin.kind : null;
  if (answer.hits.length === 0) return <NoResults answer={answer} onModels={onModels} />;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <h3 className="min-w-0 text-note text-muted">
          {plural(answer.hits.length, 'file')}{answer.total > answer.hits.length ? ` of ${answer.total} that match` : ''} for <Bidi className="font-semibold text-ink">“{answer.query}”</Bidi>
        </h3>
        <Button className="ms-auto" icon={Paperclip} tone={picked.size ? 'primary' : 'default'} disabled={picked.size === 0} onClick={onAttach}>
          {toConversation ? (picked.size ? `Add ${plural(picked.size, 'file')} to the conversation` : 'Add files to the conversation')
            : picked.size ? `Start a chat with ${plural(picked.size, 'file')}` : 'Add files to a chat'}
        </Button>
      </div>
      <p className="-mt-1 flex flex-wrap items-center gap-1.5 px-4 pb-3 text-meta text-muted">
        {answer.fastPath
          ? <><Zap aria-hidden className="size-3.5" />Direct match on a name, path or exact phrase: answered by words alone, without meaning search or neighbours.</>
          : <>Searched with: <span className="text-ink">{STRATEGY[answer.strategy].label}</span></>}
        {oneOrigin && <span>· Every file here: {lookOf(ORIGIN, oneOrigin).label.toLowerCase()}</span>}
      </p>
      {answer.meaningPending && (
        <p role="status" className="-mt-1 flex flex-wrap items-center gap-1.5 px-4 pb-3 text-meta text-muted">
          <Hourglass aria-hidden className="size-3.5" />Still reading this project by meaning — {pendingText(answer.meaningPending)}
        </p>
      )}
      {kinds.length > 1 && (
        <div role="group" aria-label="Show files of type" className="flex flex-wrap gap-1.5 px-4 pb-3">
          {[{ id: '' as const, label: 'All', count: answer.hits.length }, ...kinds.map((k) => ({ ...k, label: FILE_KINDS[k.id].label }))].map((k) => (
            <button key={k.id || 'all'} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}
              className={cx('h-7 rounded-full border px-3 text-meta transition-colors', kind === k.id ? 'border-live/60 bg-live-soft text-ink' : 'border-rule-strong text-muted hover:text-ink')}>
              {k.label} <span className="tabular-nums text-faint">{k.count}</span>
            </button>
          ))}
        </div>
      )}
      <ul className="divide-y divide-rule border-t border-rule">
        {shown.map((h, i) => (
          <FragmentWithLead key={hitKey(h)} lead={i === firstLead}>
            <Result hit={h} picked={picked.has(hitKey(h))} onPick={() => onPick(hitKey(h))} onOpen={() => onOpen(h)} opened={opened === hitKey(h)} showOrigin={!oneOrigin} />
          </FragmentWithLead>
        ))}
      </ul>
      <p className="border-t border-rule px-4 py-2.5 text-meta text-faint">Added files are listed in the new chat's first message; the agent opens and reads them itself.</p>
    </div>
  );
}

// Weaker leads always follow the strong matches; a quiet heading marks where they start.
function FragmentWithLead({ lead, children }: { lead: boolean; children: ReactNode }) {
  return (
    <>
      {lead && (
        <li className="flex items-center gap-2 bg-sunk/60 px-4 py-1.5 text-meta text-muted">
          <CircleDashed aria-hidden className="size-3.5" />Weaker leads: fewer of your words, or close only in meaning
        </li>
      )}
      {children}
    </>
  );
}
