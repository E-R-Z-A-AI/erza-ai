import { Square, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect } from 'react';
import { cx } from '../../shared/ui.tsx';
import { useErzaState } from './erzaState.ts';
import { dismissSpeakHint, setSpeakAnswers, useSpeakAnswers, useSpeakHint } from './prefs.ts';
import { speechSupported, stopSpeaking } from './speech.ts';

// Whether answers are read aloud, and the way to stop one being read. A voice question reads its answer whatever this says.
export function SpeakControls({ compact = false }: { compact?: boolean }) {
  const on = useSpeakAnswers();
  const hint = useSpeakHint() && compact;
  const speaking = useErzaState() === 'speaking';
  useEffect(() => stopSpeaking, []);
  if (!speechSupported()) return null;
  return (
    <div className={cx('group flex flex-wrap items-center gap-2', !hint && 'relative')}>
      <button type="button" aria-pressed={on} onClick={() => { dismissSpeakHint(); setSpeakAnswers(!on); }} aria-label={compact ? `Read answers aloud: ${on ? 'on' : 'off'}` : undefined} title={compact ? `Read answers aloud: ${on ? 'on' : 'off'}` : undefined}
        className={cx('inline-flex h-8 items-center gap-1.5 rounded-full text-note transition-colors', compact ? 'size-8.5 justify-center' : 'px-2.5', on ? 'bg-live-soft text-live' : 'text-muted hover:bg-bubble-hi hover:text-ink')}>
        {on ? <Volume2 aria-hidden className="size-4" /> : <VolumeX aria-hidden className="size-4" />}
        {!compact && <>Read answers aloud: {on ? 'on' : 'off'}</>}
      </button>
      {compact && !hint && (
        <span aria-hidden className="pointer-events-none invisible absolute bottom-full start-0 z-20 mb-1 whitespace-nowrap rounded-box bg-bubble-hi px-2.5 py-1 text-meta text-ink shadow-pop group-hover:visible group-focus-within:visible">
          Read answers aloud: {on ? 'on' : 'off'}
        </span>
      )}
      {hint && (
        <p role="status" className="absolute bottom-full end-2.5 z-20 mb-1 flex w-max max-w-[min(18rem,calc(100vw-2rem))] items-center gap-1 rounded-box bg-bubble-hi py-1 ps-2.5 pe-1 text-meta text-ink shadow-pop">
          Turn this on to hear ERZA's answers
          <button type="button" onClick={dismissSpeakHint} aria-label="Dismiss the hint" className="grid size-6 shrink-0 place-items-center rounded-full text-muted hover:bg-bubble hover:text-ink"><X aria-hidden className="size-3.5" /></button>
        </p>
      )}
      {speaking && (
        <button type="button" onClick={stopSpeaking} aria-label={compact ? 'Stop speaking' : undefined} title={compact ? 'Stop speaking' : undefined}
          className={cx('inline-flex items-center gap-1.5 rounded-full bg-live-soft text-note font-medium text-live hover:brightness-95', compact ? 'size-8.5 justify-center' : 'h-8 px-2.5')}>
          <Square aria-hidden className="size-3.5 fill-current" />{!compact && 'Stop speaking'}
        </button>
      )}
    </div>
  );
}
