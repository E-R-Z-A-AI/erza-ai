import { Square, Volume2, VolumeX } from 'lucide-react';
import { useEffect } from 'react';
import { cx } from '../../shared/ui.tsx';
import { useErzaState } from './erzaState.ts';
import { setSpeakAnswers, useSpeakAnswers } from './prefs.ts';
import { speechSupported, stopSpeaking } from './speech.ts';

// Whether answers are read aloud, and the way to stop one being read. A voice question reads its answer whatever this says.
export function SpeakControls({ compact = false }: { compact?: boolean }) {
  const on = useSpeakAnswers();
  const speaking = useErzaState() === 'speaking';
  useEffect(() => stopSpeaking, []);
  if (!speechSupported()) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={on} onClick={() => setSpeakAnswers(!on)} aria-label={compact ? `Read answers aloud: ${on ? 'on' : 'off'}` : undefined} title={compact ? 'Read answers aloud' : undefined}
        className={cx('inline-flex h-8 items-center gap-1.5 rounded-full text-note transition-colors', compact ? 'size-8.5 justify-center' : 'px-2.5', on ? 'bg-live-soft text-live' : 'text-muted hover:bg-bubble-hi hover:text-ink')}>
        {on ? <Volume2 aria-hidden className="size-4" /> : <VolumeX aria-hidden className="size-4" />}
        {!compact && <>Read answers aloud: {on ? 'on' : 'off'}</>}
      </button>
      {speaking && (
        <button type="button" onClick={stopSpeaking} aria-label={compact ? 'Stop speaking' : undefined} title={compact ? 'Stop speaking' : undefined}
          className={cx('inline-flex items-center gap-1.5 rounded-full bg-live-soft text-note font-medium text-live hover:brightness-95', compact ? 'size-8.5 justify-center' : 'h-8 px-2.5')}>
          <Square aria-hidden className="size-3.5 fill-current" />{!compact && 'Stop speaking'}
        </button>
      )}
    </div>
  );
}
