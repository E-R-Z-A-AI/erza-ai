import { ArrowUp, FileText, Loader2, Square, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useToastClearance } from '../../shared/toast.tsx';
import { Button, cx } from '../../shared/ui.tsx';
import { AttachPicker } from './AttachPicker.tsx';
import type { Sources } from './useSources.ts';
import { VoiceInput } from '../voice/index.ts';

// One box: the text grows with what is typed up to a limit, then scrolls; Enter or Ctrl/Cmd+Enter sends, Shift+Enter breaks the line.
// files: where attached files come from and the ones picked so far; typing @ at the start of a word opens the picker too.
export function Composer({ label, value, onChange, onSend, canSend, busy, placeholder, controls, files, tools, onStop, stopping, above, onGo, roomy, className }: {
  label: string; value: string; onChange: (text: string) => void; onSend: () => void; canSend: boolean; busy?: boolean; placeholder: string;
  controls?: ReactNode; files?: { projectId: string; sessionId: string | null; sources: Sources }; tools?: ReactNode; onStop?: () => void; stopping?: boolean;
  above?: ReactNode; onGo?: (view: string) => void; roomy?: boolean; className?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLFormElement>(null);
  useToastClearance(box);
  const picker = useId();
  // Where an @ opened the picker, and how many files were attached then; the @ goes once a file is picked.
  const trigger = useRef<{ at: number; had: number } | null>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  const attached = files?.sources.list ?? [];
  const ready = canSend && (value.trim() !== '' || attached.length > 0) && !busy;
  const send = () => { if (ready) onSend(); };
  const type = (next: string, caret: number) => {
    onChange(next);
    if (!files || next.length !== value.length + 1 || next[caret - 1] !== '@' || (caret > 1 && !/\s/.test(next[caret - 2]))) return;
    trigger.current = { at: caret - 1, had: files.sources.list.length };
    document.getElementById(picker)?.showPopover();
  };
  const closed = () => {
    const t = trigger.current;
    trigger.current = null;
    if (t && attached.length > t.had && value[t.at] === '@') onChange(value.slice(0, t.at) + value.slice(t.at + 1));
    requestAnimationFrame(() => field.current?.focus());
  };
  const insert = (text: string) => {
    const el = field.current;
    const at = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const before = value.slice(0, at);
    const after = value.slice(end);
    const piece = `${before && !/\s$/.test(before) ? ' ' : ''}${text}${after && !/^\s/.test(after) ? ' ' : ''}`;
    onChange(before + piece + after);
    requestAnimationFrame(() => { if (!el) return; el.focus(); el.setSelectionRange(at + piece.length, at + piece.length); });
  };

  // Only the box's own submit sends: a form in one of its panels bubbles here too.
  return (
    <form ref={box} aria-label={label} onSubmit={(e) => { e.preventDefault(); if (e.target === e.currentTarget) send(); }}
      className={cx('surface rounded-[20px] shadow-pop transition-colors has-[textarea:focus-visible]:border-[color-mix(in_srgb,var(--live)_55%,var(--user))]', className)}>
      {above}
      {attached.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5 px-3 pt-3">
          {attached.map((s) => (
            <li key={s.path} className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-sunk ps-2.5 pe-0.5 text-meta text-ink" title={s.path}>
              <FileText aria-hidden className="size-3.5 shrink-0 text-faint" />
              <span dir="auto" className="bidi truncate">{s.path.split('/').pop()}</span>
              <button type="button" onClick={() => { files?.sources.remove(s.path); field.current?.focus(); }} aria-label={`Remove ${s.path}`} title="Remove"
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-ink">
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="block cursor-text px-4 pt-3.5">
        <span className="sr-only">{label}</span>
        <textarea ref={field} value={value} onChange={(e) => type(e.target.value, e.target.selectionStart)} rows={1} dir="auto" placeholder={placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          className={cx('bidi block max-h-[min(40dvh,22rem)] w-full resize-none overflow-y-auto bg-transparent text-read leading-[1.65] text-ink outline-none placeholder:text-faint focus-visible:outline-none',
            roomy ? 'min-h-[3.3em]' : 'min-h-[1.65em]')} />
      </label>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 px-2.5 pt-2 pb-2.5">
        {controls && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1.5 max-sm:basis-full sm:me-1">{controls}</div>}
        <div className="flex min-w-0 grow items-center gap-0.5">
          {files && <AttachPicker id={picker} projectId={files.projectId} sessionId={files.sessionId} sources={files.sources} onGo={onGo} onClose={closed} />}
          <VoiceInput onText={insert} onGo={onGo} />
          {tools}
        </div>
        {onStop && <Button tone="danger" icon={Square} busy={stopping} onClick={onStop}>{stopping ? 'Stopping…' : 'Stop'}</Button>}
        {(!onStop || canSend) && (
          <button type="submit" aria-label="Send" title="Send (Enter)" disabled={!ready}
            className="ms-auto inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-live-fill text-on-live shadow-glow transition-[background-color,filter,color] hover:brightness-110 disabled:cursor-not-allowed disabled:bg-rule disabled:text-faint disabled:shadow-none">
            {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <ArrowUp aria-hidden className="size-4" strokeWidth={2.25} />}
          </button>
        )}
      </div>
    </form>
  );
}
