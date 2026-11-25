import { Loader2, Mic, Square } from 'lucide-react';
import { focusNext } from '../../shared/draft.ts';
import { useEffect, useRef, useState } from 'react';
import { cx } from '../../shared/ui.tsx';
import { transcriptionNotice } from './availability.ts';
import { SpeechSetupAction } from './SpeechSetupAction.tsx';
import { startRecording, transcribe, VoiceError, type Recording } from './recorder.ts';

type Phase = 'idle' | 'recording' | 'transcribing';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// Records with the browser's own recorder and stops by itself after a pause; the bridge turns the audio into text.
export function VoiceInput({ onText, onGo, compact = false }: { onText: (text: string) => void; onGo?: (view: string) => void; compact?: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [partial, setPartial] = useState('');
  const [error, setError] = useState<{ text: string; models?: boolean; setup?: boolean } | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const deliver = useRef(onText);
  deliver.current = onText;

  useEffect(() => {
    if (phase !== 'recording') return;
    const started = Date.now();
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(tick);
  }, [phase]);
  useEffect(() => () => recording.current?.cancel(), []);
  useEffect(() => { void transcriptionNotice().then((n) => setUnavailable(n?.text ?? null)); }, []);

  const start = async () => {
    setError(null);
    let r: Recording;
    try { r = await startRecording({ autoStop: true, onPartial: setPartial }); } catch (e) { setError({ text: (e as Error).message, models: e instanceof VoiceError && e.models, setup: e instanceof VoiceError && e.setup }); return; }
    recording.current = r;
    setSeconds(0); setPartial('');
    setPhase('recording');
    const audio = await r.done;
    recording.current = null;
    setPartial('');
    if (!audio) { setPhase('idle'); return; }
    setPhase('transcribing');
    try { deliver.current(await transcribe(audio)); } catch (e) { setError({ text: (e as Error).message, models: e instanceof VoiceError && e.models, setup: e instanceof VoiceError && e.setup }); } finally { setPhase('idle'); }
  };

  const recordingNow = phase === 'recording';
  return (
    <span className="relative inline-flex items-center">
      <button type="button" onClick={() => (recordingNow ? recording.current?.stop() : void start())} disabled={phase === 'transcribing'}
        aria-label={recordingNow ? `Stop recording, ${clock(seconds)}` : phase === 'transcribing' ? 'Transcribing' : 'Speak a message'} aria-pressed={recordingNow}
        title={recordingNow ? 'Stop recording' : unavailable ?? 'Speak a message'}
        className={cx('inline-flex items-center justify-center gap-1.5 rounded-full px-2 text-note transition-colors disabled:cursor-wait', compact ? 'h-8.5 min-w-8.5' : 'h-8 min-w-8',
          recordingNow ? 'bg-live-soft text-live' : 'text-muted hover:bg-bubble-hi hover:text-ink')}>
        {phase === 'transcribing' ? <Loader2 aria-hidden className="size-4 animate-spin" /> : recordingNow ? <Square aria-hidden className="size-3.5 fill-current" /> : <Mic aria-hidden className="size-4" />}
        {recordingNow && <><span aria-hidden className="size-1.5 animate-pulse rounded-full bg-live" /><span className="tabular-nums">{clock(seconds)}</span></>}
      </button>
      {partial && <span dir="auto" className="absolute start-0 bottom-full z-10 mb-2 w-[min(20rem,80vw)] rounded-box border border-rule bg-paper px-3 py-2 text-meta text-muted shadow-pop">{partial}</span>}
      <span role="status" className="sr-only">{recordingNow ? 'Recording' : phase === 'transcribing' ? 'Transcribing the recording' : ''}</span>
      {error && (
        <span role="alert" className="absolute start-0 bottom-full z-10 mb-2 w-[min(20rem,80vw)] rounded-box border border-bad/30 bg-bad-soft px-3 py-2 text-meta text-ink shadow-pop">
          {error.text}
          {error.setup && <SpeechSetupAction />}
          {error.models && onGo && <> <button type="button" className="font-medium text-live hover:underline" onClick={() => { focusNext('models', 'services'); onGo('models'); }}>Open Models</button></>}
          <button type="button" className="ms-2 text-muted hover:text-ink" onClick={() => setError(null)}>Dismiss</button>
        </span>
      )}
    </span>
  );
}
