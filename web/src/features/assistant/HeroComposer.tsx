import { ArrowUp } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useDeveloperTools } from '../../shared/developerTools.ts';
import { useToastClearance } from '../../shared/toast.tsx';
import { cx } from '../../shared/ui.tsx';
import { ConversationToggle, SpeakControls, VoiceInput } from '../voice/index.ts';
import { ChatModelControl } from './ChatModelControl.tsx';
import './conversation.css';

interface Props {
  value: string; onChange: (text: string) => void; onDictated: (text: string) => void; onSend: () => void; busy: boolean; placeholder: string;
  boxRef: RefObject<HTMLTextAreaElement | null>; roomy?: boolean; onHeard: (text: string) => Promise<void>; onGo: (view: string, projectId?: string | null) => void;
}

// Enter and Ctrl+Enter send, Shift+Enter breaks the line; dictation language stays on auto, so the badge only says so.
export function HeroComposer({ value, onChange, onDictated, onSend, busy, placeholder, boxRef, roomy = false, onHeard, onGo }: Props) {
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (value.trim()) onSend();
  };
  const armed = value.trim().length > 0;
  const form = useRef<HTMLFormElement>(null);
  useToastClearance(form);
  const developer = useDeveloperTools();
  // Ready to type on a computer; on a phone the keyboard would cover the examples.
  useEffect(() => { if (roomy && window.matchMedia('(pointer: fine)').matches) boxRef.current?.focus({ preventScroll: true }); }, [roomy]);
  return (
    <form ref={form} onSubmit={(e) => { e.preventDefault(); if (armed) onSend(); }} title="ERZA checks with you before she runs, writes or deletes anything you didn't ask for."
      className="composer-box relative rounded-[20px] bg-bubble py-2.5 ps-[18px] pe-2.5 pb-2">
      <label className="sr-only" htmlFor="ask-erza">Ask ERZA</label>
      <textarea id="ask-erza" ref={boxRef} value={value} rows={1} dir="auto" onChange={(e) => onChange(e.target.value)} onKeyDown={key} placeholder={placeholder}
        className={cx('bidi block max-h-35 w-full resize-none bg-transparent pt-[3px] text-read text-ink outline-none placeholder:text-faint', roomy ? 'min-h-16' : 'min-h-6')} />
      <div className="mt-1 flex items-center justify-end gap-1">
        {developer && <ChatModelControl onGo={onGo} />}
        <SpeakControls compact />
        <span role="img" dir="ltr" aria-label="Dictation language: automatic, English and Arabic" title="Dictation language: automatic, English and Arabic" className="inline-flex h-8.5 items-center rounded-full px-2.5 text-label font-medium text-muted">EN · ع</span>
        <VoiceInput compact onText={onDictated} onGo={onGo} />
        <ConversationToggle compact onGo={onGo} ask={onHeard} />
        <button type="submit" aria-label="Ask" disabled={!armed}
          className={cx('grid size-8.5 place-items-center rounded-full text-on-live transition-[background,transform] duration-150 active:scale-95', armed ? 'bg-accent hover:bg-accent-hi' : 'bg-bubble-hi text-faint', busy && 'animate-pulse')}>
          <ArrowUp aria-hidden className="size-[18px]" strokeWidth={1.8} />
        </button>
      </div>
    </form>
  );
}
