import { BookOpen, Check, PanelRight, Pencil, ShieldAlert, ShieldCheck, ShieldOff, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { endedUnanswered, type SessionRecord, type TaskSpend } from '../../../../contracts/api.ts';
import { sessionLook } from '../../shared/status.ts';
import { taskSpendText } from '../../shared/usage.ts';
import { Bidi, Button, INPUT, StateText, cx } from '../../shared/ui.tsx';
import { runtimeWithModel } from './modelLabel.ts';
import { ContextChip } from './ContextChip.tsx';
import { liveCostText, type LiveCost } from './liveCost.ts';
import { SampleBadge } from '../sample/index.ts';
import { BrowserButton } from '../browser/index.ts';

export function SessionHeader({ record, spend, runtime, modeLabel, active, dangerous, studyLimit, unchecked = null, details, renaming, onRename, onDelete, onDetails, share = null, threshold = null, compactNote = null, liveCost = null }: {
  liveCost?: LiveCost | null;
  share?: number | null; threshold?: number | null; compactNote?: string | null;
  record: SessionRecord; spend: TaskSpend | null; runtime: string; modeLabel: string; active: boolean; dangerous: boolean; studyLimit?: string | null; unchecked?: string | null; details: boolean; renaming: boolean;
  onRename: (title: string) => Promise<boolean>; onDelete?: () => void; onDetails: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const stop = record.events.findLast((e) => e.kind === 'status' && e.status === 'cancelled') as { stop?: 'confirmed' | 'unconfirmed' } | undefined;
  const save = async (title: string) => { if (await onRename(title)) setDraft(null); };
  return (
    <header className="sticky top-(--topbar-h) z-10 -mx-1 bg-ground px-1 pt-1 lg:top-0">
      <div className="flex min-w-0 items-start gap-3 border-b border-rule pt-2 pb-3">
        <div className="min-w-0 flex-1">
          {draft === null ? (
            <div className="group flex min-w-0 items-center gap-1">
              <h2 className="truncate text-heading font-semibold" title={record.title}><Bidi>{record.title}</Bidi></h2>
              {record.sample && <SampleBadge />}
              <button type="button" onClick={() => setDraft(record.title)} aria-label="Rename conversation" title="Rename"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-box text-faint transition-opacity hover:bg-sunk hover:text-ink pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100">
                <Pencil aria-hidden className="size-3.5" />
              </button>
            </div>
          ) : (
            <form aria-label="Rename conversation" className="flex min-w-0 items-center gap-1" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void save(draft); }}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); } }}>
              <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Conversation title" dir="auto" className={cx('bidi h-8 font-semibold', INPUT)} />
              <Button type="submit" tone="quiet" icon={Check} busy={renaming} disabled={!draft.trim()} aria-label="Save title" className="px-2" />
              <Button tone="quiet" icon={X} aria-label="Cancel renaming" onClick={() => setDraft(null)} className="px-2" />
            </form>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-muted">
            <StateText look={sessionLook(record.status, stop?.stop, endedUnanswered(record))} />
            <span><span aria-hidden className="me-2">·</span>{runtimeWithModel(runtime, record)} · {modeLabel}{record.persona && <> · as <Bidi>{record.persona.name}</Bidi></>}</span>
            {record.withoutIsolation && <><span aria-hidden>·</span><span data-testid="isolation-choice" title={record.sandbox?.note} className="inline-flex items-center gap-1 font-medium text-warn"><ShieldAlert aria-hidden className="size-3.5" />Not sandboxed (your choice)</span></>}
            {record.sandbox?.active && <><span aria-hidden>·</span><span data-testid="sandbox-state" title={record.sandbox.note} className="inline-flex items-center gap-1"><ShieldCheck aria-hidden className="size-3.5" />Sandboxed</span></>}
            {spend && (spend.costUsd !== null || spend.sessions > 1) && <span><span aria-hidden className="me-2">·</span>task: {taskSpendText(spend)}</span>}
            {liveCost && <span><span aria-hidden className="me-2">·</span><span data-testid="live-cost" title="Estimated from the tokens streamed so far and the price table; the agent's own figure replaces it when the turn ends." className="tabular-nums">{liveCostText(liveCost)}</span></span>}
            {(share !== null || record.contextBlind) && <span><span aria-hidden className="me-2">·</span><ContextChip share={share} threshold={threshold} blind={!!record.contextBlind} compactNote={compactNote} /></span>}
          </div>
        </div>
        {!active && onDelete && <Button tone="quiet" icon={Trash2} aria-label="Delete conversation" title="Delete conversation" className="px-2.5" onClick={onDelete} />}
        <BrowserButton projectId={record.projectId} sessionId={record.id} />
        <Button tone="quiet" icon={PanelRight} aria-expanded={details} aria-controls="session-details" onClick={onDetails} className="px-2.5"><span className="max-sm:sr-only">Details</span></Button>
      </div>
      {dangerous && (
        <div role="status" className="mt-2 flex items-start gap-2 rounded-box border border-bad/30 bg-bad-soft px-3 py-2 text-note text-ink">
          <ShieldOff aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />
          <span><span className="font-semibold text-bad">Permissions bypassed.</span> {active ? 'This agent is running' : 'This chat ran'} every tool without asking you first.</span>
        </div>
      )}
      {record.sandbox && !record.sandbox.active && !record.sandbox.quiet && (
        <div role="status" data-testid="sandbox-state" className="mt-2 flex items-start gap-2 rounded-box border border-warn/40 bg-warn-soft px-3 py-2 text-note text-ink">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>{record.sandbox.note}</span>
        </div>
      )}
      {unchecked && (
        <div role="status" data-testid="mode-unchecked" className="mt-2 flex items-start gap-2 rounded-box border border-warn/40 bg-warn-soft px-3 py-2 text-note text-ink">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>{unchecked}</span>
        </div>
      )}
      {record.study && (
        <div role="status" className="mt-2 flex items-start gap-2 rounded-box border border-rule bg-sunk px-3 py-2 text-note text-ink">
          <BookOpen aria-hidden className="mt-0.5 size-4 shrink-0 text-live" />
          <span><span className="font-semibold">Study mode.</span>{unchecked ? '' : ' This chat only read the project: its tools did not run and no file changed.'}{studyLimit ? ` Declared limit: ${studyLimit}` : ''}</span>
        </div>
      )}
    </header>
  );
}
