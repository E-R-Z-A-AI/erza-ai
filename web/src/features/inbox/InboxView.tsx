import { Check, ChevronDown, ChevronsDown } from 'lucide-react';
import { useState } from 'react';
import { INBOX_KINDS, type InboxItem, type InboxKind, type MergeDraftResponse } from '../../../../contracts/api.ts';
import { takeFocus } from '../../shared/draft.ts';
import { toast } from '../../shared/toast.tsx';
import { settings } from '../../shared/settings.ts';
import { Button, Notice, PageHeader, Pending, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ApprovalCard } from '../approvals/index.ts';
import { DocDraftReview } from '../kit-numbers/index.ts';
import { ProposalReview } from '../improvement/index.ts';
import { SCOPE_FOCUS, ScopeRequestPanel } from '../scope-approval/index.ts';
import { DraftReview } from '../skills/index.ts';
import { DecidedLog } from './DecidedLog.tsx';
import { folded, mergeRepeats } from './fold.ts';
import type { InboxLine } from './fold.ts';
import { InboxRow } from './InboxRow.tsx';
import { NoteBody } from './NoteBody.tsx';
import { inProject, keepProject, projectChoices, readProject } from './projectFilter.ts';
import { kindChip, kindName } from './look.ts';
import { keepAnswered, openItem, loadMoreApprovals, refreshInbox, settleAll, useInbox } from './store.ts';

type Go = (view: string, projectId?: string | null) => void;

function DraftHere({ item, onDone }: { item: InboxItem; onDone: () => void }) {
  const { data, error } = useResource<MergeDraftResponse>(`/api/skills/merge/${encodeURIComponent(item.open.focus ?? '')}`);
  const done = () => { onDone(); void refreshInbox(); };
  return (
    <li className="bg-bubble px-3 pb-3">
      {error ? <Notice tone="bad" title="This draft could not be opened">{error}</Notice>
        : !data ? <p role="status" className="text-body text-muted">Opening the draft…</p>
          : <DraftReview draft={data.draft} onSaved={(s) => { toast({ title: 'Skill saved', detail: s.name }); done(); }} onDiscard={() => { toast({ title: 'Draft discarded', detail: item.title }); done(); }} />}
    </li>
  );
}

const KIT_DRAFT = 'kitdraft:';
const IMPROVEMENT = 'improvement:';
const INBOX_SUB = 'What needs you, across every project.';

export function InboxView({ onGo }: { onGo: Go }) {
  const { data, error, counts, items: all, waiting: allWaiting, moreApprovals, loadingMore } = useInbox();
  const [expanded, setExpanded] = useState<string | null>(() => takeFocus('inbox'));
  const [only, setOnly] = useState<InboxKind | null>(null);
  const [chosen, setChosen] = useState<string | null>(readProject);

  if (!data) return <div className="space-y-6"><PageHeader title="Inbox" sub={INBOX_SUB} /><Pending error={error} failed="The inbox did not load" onRetry={() => void refreshInbox()} label="Loading the inbox…" shape="rows" rows={5} /></div>;
  const choices = projectChoices(all);
  const project = chosen && choices.some((c) => c.value === chosen) ? chosen : null;
  const items = inProject(all, project);
  const waiting = project ? items.length : allWaiting;
  const count = (k: InboxKind) => (project ? items.filter((i) => i.kind === k).length : (counts ?? data.counts)[k]);
  const pickProject = (value: string | null) => { setChosen(value); keepProject(value); };
  const kinds = INBOX_KINDS.filter((k) => count(k) > 0);
  const kind = only && kinds.includes(only) ? only : null;
  const shown = kind ? items.filter((i) => i.kind === kind) : items;
  const total = kind ? count(kind) : waiting;
  const lines = folded(mergeRepeats(shown), kind ? Infinity : settings.inboxKindShown);
  const groups = INBOX_KINDS.map((k) => ({ kind: k, lines: lines.filter((l) => l.kind === k) })).filter((g) => g.lines.length > 0);
  // Only a kind whose every line settles with the same one action can be settled at once.
  const labels = new Set(shown.map((i) => i.action?.label ?? null));
  const bulk = shown.length > 1 && labels.size === 1 ? [...labels][0] : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Inbox" sub={INBOX_SUB} />
      {error && <Notice tone="warn" title="Showing what was read last">{error}</Notice>}
      {data.unavailable.length > 0 && (
        <Notice tone="warn" title="Some things could not be checked just now">
          <ul className="list-disc ps-4">{data.unavailable.map((u) => <li key={`${u.kind}:${u.error}`}>{kindName(u.kind)}: <span dir="auto" className="bidi">{u.error}</span></li>)}</ul>
        </Notice>
      )}
      {items.length === 0 ? (
        <p className="rounded-panel bg-bubble px-4 py-3 text-body text-muted">
          Nothing needs you right now. Decisions, memories to keep, proposals and drafts show up here as they happen.
        </p>
      ) : (
        <section aria-labelledby="inbox-waiting" className="space-y-3">
          <h2 id="inbox-waiting" className="flex items-baseline gap-2 text-heading font-semibold text-ink">Needs you<span className="text-body font-normal text-faint">{waiting}</span></h2>
          <div className="flex flex-wrap items-center gap-1.5">
          {choices.length > 1 && (
            <select aria-label="Project" value={project ?? ''} onChange={(e) => pickProject(e.target.value || null)}
              className="h-8 max-w-full rounded-box border border-rule-strong bg-paper px-2 text-body text-ink">
              <option value="">All projects</option>
              {choices.map((c) => <option key={c.value} value={c.value}>{c.label} ({c.count})</option>)}
            </select>
          )}
          {kinds.length > 1 && (
            <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
              {[null, ...kinds].map((k) => {
                const chip = k ? kindChip(k) : null;
                return (
                  <button key={k ?? 'all'} type="button" aria-pressed={kind === k} onClick={() => setOnly(k)}
                    className={cx('inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-body font-medium transition-colors', kind === k ? 'bg-bubble-press text-ink' : 'bg-bubble text-muted hover:bg-bubble-hi hover:text-ink')}>
                    {chip && <chip.icon aria-hidden className="size-4" />}{chip?.label ?? 'All'}<span className="font-normal text-faint">{k ? count(k) : waiting}</span>
                  </button>
                );
              })}
            </div>
          )}
          </div>
          {groups.map((g) => (
            <section key={g.kind} aria-label={kindChip(g.kind).label} className="space-y-1.5">
              {!kind && (
                <h3 className="flex items-center gap-1.5 px-1 text-caption font-semibold text-muted">
                  {(() => { const chip = kindChip(g.kind); return <chip.icon aria-hidden className="size-3.5" />; })()}{kindChip(g.kind).label}<span className="font-normal text-faint">{count(g.kind)}</span>
                </h3>
              )}
              <ul aria-label={groups.length > 1 ? undefined : 'Needs you'} className="@container divide-y divide-rule border-y border-rule">
                {g.lines.map((line) => 'more' in line ? (
                  <li key={`more:${line.kind}`} className="px-3 py-1.5">
                    <Button tone="quiet" icon={ChevronDown} onClick={() => setOnly(line.kind)}>{line.more} more: {kindChip(line.kind).label}</Button>
                  </li>
                ) : (
                  <InboxItemLine key={line.id} item={line} onGo={onGo} expanded={expanded === (line.open.focus ?? line.id) && line.open.view === 'inbox'}
                    onToggle={() => setExpanded((was) => (was === (line.open.focus ?? line.id) ? null : line.open.focus ?? line.id))} />
                ))}
              </ul>
            </section>
          ))}
          {(kind || kinds.length === 1) && bulk && (
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={Check} onClick={() => settleAll(shown, bulk)}>{bulk}: all {shown.length}</Button>
              <span className="text-meta text-faint">The note that follows can undo it, for all of them.</span>
            </div>
          )}
          {moreApprovals && (!kind || kind === 'approval') && (
            <div><Button tone="quiet" icon={ChevronsDown} disabled={loadingMore} onClick={() => void loadMoreApprovals()}>{loadingMore ? 'Loading…' : 'Load more decisions'}</Button></div>
          )}
          {total > shown.length && <p className="text-meta text-muted">Showing the newest {shown.length} of {total}.</p>}
        </section>
      )}
      <DecidedLog />
    </div>
  );
}

function InboxItemLine({ item, onGo, expanded, onToggle }: { item: InboxLine; onGo: Go; expanded: boolean; onToggle: () => void }) {
  if (item.approval) {
    return (
      <li className="px-3 py-2.5">
        <ApprovalCard card={item.approval} onOpenRun={() => openItem(item, onGo)} onAnswered={() => { keepAnswered(item); void refreshInbox(); }} />
      </li>
    );
  }
  return (
    <>
      <InboxRow item={item} onGo={onGo} expanded={expanded} onExpand={onToggle} />
      {expanded && item.id.startsWith(IMPROVEMENT) ? <ProposalReview id={item.id.slice(IMPROVEMENT.length)} onDone={() => { onToggle(); void refreshInbox(); }} />
        : expanded && item.open.focus?.startsWith(SCOPE_FOCUS) && item.projectId ? <li className="bg-bubble px-3 pb-3"><ScopeRequestPanel projectId={item.projectId} cardId={item.open.focus.slice(SCOPE_FOCUS.length)} onDone={() => { onToggle(); void refreshInbox(); }} /></li>
        : expanded && (item.open.focus?.startsWith(KIT_DRAFT)
        ? <li className="bg-bubble px-3 pb-3"><DocDraftReview id={item.open.focus.slice(KIT_DRAFT.length)} onDone={() => { onToggle(); void refreshInbox(); }} /></li>
        : item.open.focus ? <DraftHere item={item} onDone={onToggle} />
        : <NoteBody item={item} onClose={onToggle} />)}
    </>
  );
}
