import { ChevronRight, MessageSquare } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ReviewAnchor, ReviewComment } from '../../../../../contracts/api.ts';
import { Bidi, Button, TEXTAREA, cx } from '../../../shared/ui.tsx';
import type { Located } from './anchor.ts';
import { CommentCard } from './CommentCard.tsx';

function Draft({ anchor, textChars, onSave, onCancel }: { anchor: ReviewAnchor; textChars: number; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { await onSave(text); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <form aria-label="New comment" onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-2 rounded-box border border-live/60 bg-paper p-3">
      <Bidi as="p" className="line-clamp-4 border-s-2 border-live ps-2 text-note text-muted">{anchor.quote}</Bidi>
      <textarea autoFocus aria-label="Your comment" placeholder="What should change here?" value={text} maxLength={textChars} rows={3} dir="auto"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(); } if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
        className={cx(TEXTAREA, 'text-body')} />
      {error && <p role="alert" className="text-meta text-bad">{error}</p>}
      <div className="flex items-center gap-2">
        <Button type="submit" tone="primary" busy={busy} disabled={!text.trim()}>Save comment</Button>
        <Button tone="quiet" onClick={onCancel}>Cancel</Button>
        <span className="ms-auto hidden text-label text-faint sm:inline">Ctrl Enter saves</span>
      </div>
    </form>
  );
}

// Comments on the file beside it (under it on a phone): open ones first, resolved ones folded away.
export function CommentsPanel({ comments, located, active, draft, textChars, hint, send, onActivate, onSave, onCancel, onUpdate, onRemove }: {
  comments: ReviewComment[]; located: Map<string, Located> | null; active: string | null; draft: ReviewAnchor | null; textChars: number;
  hint: ReactNode; send: ReactNode;
  onActivate: (id: string) => void; onSave: (text: string) => Promise<void>; onCancel: () => void;
  onUpdate: (id: string, patch: { text?: string; resolved?: boolean }) => Promise<void>; onRemove: (id: string) => Promise<void>;
}) {
  const open = comments.filter((c) => !c.resolved);
  const resolved = comments.filter((c) => c.resolved);
  const card = (c: ReviewComment) => (
    <CommentCard key={c.id} comment={c} located={located?.get(c.id) ?? null} active={active === c.id} textChars={textChars}
      onActivate={() => onActivate(c.id)} onUpdate={(p) => onUpdate(c.id, p)} onRemove={() => onRemove(c.id)} />
  );
  return (
    <section aria-label="Comments" className="space-y-3">
      <h3 className="flex items-baseline gap-2 text-heading font-semibold text-ink">Comments<span className="text-body font-normal text-faint tabular-nums">{open.length}</span></h3>
      {draft && <Draft key={`${draft.at}:${draft.quote.length}`} anchor={draft} textChars={textChars} onSave={onSave} onCancel={onCancel} />}
      {!draft && open.length === 0 && (
        <div className="flex gap-2.5 rounded-box border border-dashed border-rule-strong px-3 py-3 text-note text-muted">
          <MessageSquare aria-hidden className="mt-0.5 size-4 shrink-0 text-faint" /><div>{hint}</div>
        </div>
      )}
      {open.length > 0 && <ul className="space-y-2">{open.map(card)}</ul>}
      {open.length > 0 && send}
      {resolved.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer items-center gap-1 text-note font-medium text-muted select-none hover:text-ink">
            <ChevronRight aria-hidden className="size-4 transition-transform group-open:rotate-90 rtl:-scale-x-100" />Resolved {resolved.length}
          </summary>
          <ul className="mt-2 space-y-2">{resolved.map(card)}</ul>
        </details>
      )}
    </section>
  );
}
