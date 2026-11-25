import { Check, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReviewComment } from '../../../../../contracts/api.ts';
import { toastError } from '../../../shared/toast.tsx';
import { Bidi, Button, StateText, TEXTAREA, When, cx } from '../../../shared/ui.tsx';
import { anchorLook } from '../looks.ts';
import type { Located } from './anchor.ts';

export function CommentCard({ comment: c, located, active, textChars, onActivate, onUpdate, onRemove }: {
  comment: ReviewComment; located: Located | null; active: boolean; textChars: number;
  onActivate: () => void; onUpdate: (patch: { text?: string; resolved?: boolean }) => Promise<void>; onRemove: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const look = located ? anchorLook(located.state, c.handedAt !== null) : null;
  const run = async (job: () => Promise<void>) => { setBusy(true); try { await job(); } catch (e) { toastError('Not saved', e); } finally { setBusy(false); } };
  return (
    <li className={cx('group relative space-y-2 rounded-box border px-3 py-2.5 transition-colors', active ? 'border-live/60 bg-live-soft' : 'border-rule bg-paper hover:border-rule-strong', c.resolved && 'opacity-75')}>
      <button type="button" onClick={onActivate} aria-label={`Show the passage: ${c.quote.slice(0, 80)}`} className="block w-full text-start">
        <Bidi as="p" className={cx('line-clamp-3 border-s-2 ps-2 text-note text-muted', active ? 'border-live' : 'border-rule-strong')}>{c.quote}</Bidi>
      </button>
      {editing === null
        ? <Bidi as="p" className="text-body whitespace-pre-wrap text-ink">{c.text}</Bidi>
        : (
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await onUpdate({ text: editing }); setEditing(null); }); }} className="space-y-2">
            <textarea autoFocus aria-label="Comment" value={editing} maxLength={textChars} rows={3} dir="auto" onChange={(e) => setEditing(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }}
              className={cx(TEXTAREA, 'text-body')} />
            <div className="flex gap-2"><Button type="submit" tone="primary" busy={busy} disabled={!editing.trim()}>Save</Button><Button tone="quiet" onClick={() => setEditing(null)}>Cancel</Button></div>
          </form>
        )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-faint">
        {look && <StateText look={look} />}
        {c.resolved && <span className="inline-flex items-center gap-1 text-ok"><Check aria-hidden className="size-3.5" />Resolved</span>}
        <span>{c.handedAt ? <>Sent <When at={c.handedAt} /></> : <>Written <When at={c.createdAt} /></>}</span>
        {editing === null && (
          <span className="ms-auto flex gap-0.5">
            <Button tone="quiet" icon={Pencil} aria-label="Edit the comment" title="Edit" className="h-7! w-7! px-0!" onClick={() => setEditing(c.text)} />
            <Button tone="quiet" icon={c.resolved ? RotateCcw : Check} aria-label={c.resolved ? 'Reopen the comment' : 'Resolve the comment'} title={c.resolved ? 'Reopen' : 'Resolve'} className="h-7! w-7! px-0!" busy={busy} onClick={() => void run(() => onUpdate({ resolved: !c.resolved }))} />
            <Button tone="quiet" icon={Trash2} aria-label="Remove the comment" title="Remove" className="h-7! w-7! px-0! hover:text-bad" busy={busy} onClick={() => void run(onRemove)} />
          </span>
        )}
      </div>
    </li>
  );
}
