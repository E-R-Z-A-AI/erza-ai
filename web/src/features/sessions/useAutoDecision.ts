import { useEffect, useState } from 'react';
import type { AutoDecision, AutoResponse, SessionStage } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';

interface Held { decision: AutoDecision | null; error: string | null; key: string }

// What Auto picks for the draft as it stands. fresh: the pick is for exactly this draft, so what is sent is what was shown;
// the server keeps that last answer to stamp on the session started from it.
export function useAutoDecision(projectId: string, prompt: string, stage: SessionStage | null, on: boolean) {
  const key = JSON.stringify([projectId, prompt, stage]);
  const [held, setHeld] = useState<Held>({ decision: null, error: null, key: '' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!on) return;
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      api<AutoResponse>('/api/agents/auto', { method: 'POST', body: { projectId, prompt, stage }, signal: abort.signal })
        .then((r) => setHeld({ decision: r.decision, error: null, key }))
        .catch((e: Error) => {
          if (e.name === 'AbortError') return;
          setHeld((h) => ({ ...h, error: e.message, key }));
          retry = setTimeout(() => setAttempt((n) => n + 1), settings.autoRetryMs);
        });
    }, settings.autoDebounceMs);
    return () => { clearTimeout(timer); clearTimeout(retry); abort.abort(); };
  }, [projectId, prompt, stage, on, key, attempt]);
  if (!on) return { decision: null, error: null, fresh: false };
  return { decision: held.decision, error: held.error, fresh: held.key === key && !held.error };
}
