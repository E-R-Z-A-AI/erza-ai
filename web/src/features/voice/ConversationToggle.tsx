import { AudioLines, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { focusNext } from '../../shared/draft.ts';
import { cx } from '../../shared/ui.tsx';
import { watchForBargeIn } from './bargeIn.ts';
import { converse } from './conversation.ts';
import { useErzaState } from './erzaState.ts';
import { NothingHeard, startRecording, transcribe, VoiceError } from './recorder.ts';
import { SpeechSetupAction } from './SpeechSetupAction.tsx';
import { stopSpeaking, whenSpoken } from './speech.ts';
import { isStopPhrase } from './stopPhrase.ts';
import { voiceSettings } from './voiceSettings.ts';

const STATUS = { idle: 'Starting…', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking' } as const;

// Hands-free: listen, ask, read the answer, listen again. `ask` runs what was said exactly as a spoken question would,
// so confirming by voice still goes only through the assistant's own voice-safe rules.
export function ConversationToggle({ ask, onGo, compact = false }: { ask: (said: string) => Promise<void>; onGo?: (view: string) => void; compact?: boolean }) {
  const [on, setOn] = useState(false);
  const [partial, setPartial] = useState('');
  const [note, setNote] = useState('');
  const [models, setModels] = useState(false);
  const [setup, setSetup] = useState(false);
  const control = useRef<AbortController | null>(null);
  const erza = useErzaState();
  const asker = useRef(ask);
  asker.current = ask;

  const end = () => { control.current?.abort(); stopSpeaking(); };
  useEffect(() => end, []);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); end(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on]);

  const begin = async () => {
    const abort = new AbortController();
    control.current = abort;
    setOn(true); setNote(''); setModels(false); setSetup(false); setPartial('');
    const cfg = await voiceSettings();
    try {
      const result = await converse({
        idleRounds: cfg.idleRounds,
        isStop: (said) => isStopPhrase(said, cfg.stopPhrases),
        async listen(signal) {
          const rec = await startRecording({ autoStop: true, onPartial: setPartial });
          signal.addEventListener('abort', () => rec.cancel(), { once: true });
          const audio = await rec.done;
          setPartial('');
          if (!audio) return null;
          try { return await transcribe(audio); } catch (e) { if (e instanceof NothingHeard) return null; throw e; }
        },
        async reply(said) {
          await asker.current(said);
          const closeMic = cfg.bargeIn ? await watchForBargeIn(stopSpeaking) : () => {};
          await whenSpoken();
          closeMic();
        },
      }, abort.signal);
      if (result === 'stopped') setNote('Conversation ended.');
      else if (result === 'quiet') setNote('Nobody spoke, so the conversation ended.');
    } catch (e) { setNote((e as Error).message); setModels(e instanceof VoiceError && e.models); setSetup(e instanceof VoiceError && e.setup); } finally { setOn(false); setPartial(''); }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={on} onClick={() => (on ? end() : void begin())} aria-label={compact ? (on ? 'End conversation' : 'Talk hands-free') : undefined} title={compact ? (on ? 'End conversation' : 'Talk hands-free') : undefined}
        className={cx('inline-flex items-center gap-1.5 rounded-full text-note transition-colors', compact ? 'size-8.5 justify-center' : 'h-8 px-2.5', on ? 'bg-live-soft text-live' : 'text-muted hover:bg-bubble-hi hover:text-ink')}>
        {on ? <Square aria-hidden className="size-3.5 fill-current" /> : <AudioLines aria-hidden className="size-4" />}
        {!compact && (on ? 'End conversation' : 'Talk hands-free')}
      </button>
      {on && <span role="status" className={cx('text-note text-live', compact && 'absolute inset-x-3 bottom-full mb-2 rounded-box bg-bubble-hi px-3 py-2')}>{STATUS[erza]}{partial ? `: ${partial}` : ''} · say stop or press Esc to end</span>}
      {!on && note && <span role="status" className={cx('text-meta text-faint', compact && 'absolute inset-x-3 bottom-full mb-2 rounded-box bg-bubble-hi px-3 py-2')}>{note}{setup && <SpeechSetupAction />}{models && onGo && <> <button type="button" className="font-medium text-live hover:underline" onClick={() => { focusNext('models', 'services'); onGo('models'); }}>Open Models</button></>}</span>}
    </div>
  );
}
