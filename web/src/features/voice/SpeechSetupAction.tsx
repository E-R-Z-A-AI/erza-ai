import { useEffect, useState } from 'react';
import type { SpeechState, VoiceStatus } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

const POLL_MS = 1_000;

export function SpeechSetupAction() {
  const [state, setState] = useState<SpeechState | null>(null);
  const [problem, setProblem] = useState('');
  const [asked, setAsked] = useState(false);
  const busy = state?.phase === 'downloading' || state?.phase === 'starting';

  useEffect(() => {
    let alive = true;
    const read = () => api<VoiceStatus>('/api/voice/status').then((s) => { if (alive) setState(s.speech); }, () => {});
    void read();
    if (!busy && !asked) return () => { alive = false; };
    const tick = setInterval(() => void read(), POLL_MS);
    return () => { alive = false; clearInterval(tick); };
  }, [busy, asked]);

  const start = () => {
    setProblem(''); setAsked(true);
    api<SpeechState>('/api/voice/speech/setup', { method: 'POST', body: {} }).then(setState, (e: Error) => { setAsked(false); setProblem(e.message); });
  };

  if (state?.phase === 'ready') return <span role="status"> Speech-to-text is ready. Press the microphone to speak.</span>;
  if (busy) return <span role="status"> Getting speech-to-text ready: {state?.phase === 'starting' ? 'starting' : `${state?.percent ?? 0}%`}</span>;
  if (!state || (state.phase !== 'offer' && state.phase !== 'failed')) return null;
  return (
    <> <button type="button" className="font-medium text-live hover:underline" onClick={start}>Set up</button>{problem && <span> {problem}</span>}</>
  );
}
