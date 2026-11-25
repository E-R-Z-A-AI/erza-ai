import { Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { Markdown } from '../../shared/Markdown.tsx';
import { Bidi, Button, TEXTAREA, cx } from '../../shared/ui.tsx';
import { RememberAction } from './RememberAction.tsx';

// Pointer devices reveal actions on hover or focus; touch screens show them only where the turn ends (quiet hides them elsewhere).
function Actions({ children, end, quiet }: { children: ReactNode; end?: boolean; quiet?: boolean }) {
  return (
    <div className={cx('flex flex-wrap items-center gap-0.5 transition-opacity [@media(hover:hover)]:opacity-0 group-focus-within/msg:opacity-100 group-hover/msg:opacity-100', end && 'justify-end', quiet && '[@media(hover:none)]:hidden')}>
      {children}
    </div>
  );
}

export function Request({ text, firstLineOnly, onResend, resending, quiet }: { text: string; firstLineOnly?: boolean; onResend?: (text: string) => void; resending?: boolean; quiet?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null && onResend) {
    const send = () => { if (draft.trim()) { onResend(draft.trim()); setDraft(null); } };
    return (
      <form aria-label="Edit and resend" className="ms-auto w-full max-w-[85%] space-y-2" onSubmit={(e) => { e.preventDefault(); send(); }}
        onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); }}>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={Math.min(10, draft.split('\n').length + 1)} dir="auto" autoFocus aria-label="Edited request"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          className={cx('text-read', TEXTAREA)} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="me-auto text-meta text-faint">Sent as the next request; the original stays above.</span>
          <Button onClick={() => setDraft(null)}>Cancel</Button>
          <Button type="submit" tone="primary" busy={resending} disabled={!draft.trim()}>Send</Button>
        </div>
      </form>
    );
  }
  return (
    <div className="group/msg flex flex-col items-end gap-1 [@media(hover:hover)]:flex-row-reverse [@media(hover:hover)]:items-start [@media(hover:hover)]:justify-start">
      <div className="max-w-[85%] rounded-panel rounded-ee-cell bg-user px-4 py-2.5 text-read text-ink">
        <span className="sr-only">You asked: </span>
        <Bidi as="div" className="break-words whitespace-pre-wrap">{text}</Bidi>
        {firstLineOnly && <div className="mt-1 text-meta text-muted">First line of the request; this chat started before full requests were kept.</div>}
      </div>
      {!firstLineOnly && (
        <Actions end quiet={quiet}>
          <CopyButton text={text} label="Copy request" />
          <RememberAction text={text} />
          {onResend && <Button tone="quiet" icon={Pencil} onClick={() => setDraft(text)} className="h-7 px-2 text-meta">Edit &amp; resend</Button>}
        </Actions>
      )}
    </div>
  );
}

const REPLY = 'rounded-panel rounded-es-cell bg-bubble px-4 py-2.5 text-read leading-relaxed text-ink';

export function Reply({ text, actions }: { text: string; actions?: boolean }) {
  if (!actions) return <Markdown text={text} className={REPLY} />;
  return (
    <div className="group/msg space-y-1">
      <Markdown text={text} className={REPLY} />
      <Actions>
        <CopyButton text={text} label="Copy reply" />
        <RememberAction text={text} />
      </Actions>
    </div>
  );
}
