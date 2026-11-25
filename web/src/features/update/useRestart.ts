import { useEffect, useRef, useState } from 'react';
import type { UpdateKind, UpdateProgress, VersionStatus } from '../../../../contracts/api.ts';
import { api, ApiError } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { toast } from '../../shared/toast.tsx';
import { bridgeAnswer, type Probe } from './bridgeAnswer.ts';
import { shortCommit } from './useVersion.ts';

export type RestartPhase = 'idle' | 'working' | 'waiting' | 'failed' | 'gone';
export interface Asking { kind: UpdateKind; why: string }

const MARK = 'erza-restart';
const BUSY = /^\d+ chats? (is|are) running/;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function awaitNewBridge(limitMs: number): Promise<boolean> {
  const until = Date.now() + limitMs;
  let wentDown = false;
  while (Date.now() < until) {
    await sleep(settings.bridgeRetryMs);
    let probe: Probe = { kind: 'ok' };
    try { await api('/api/health?ping=1', { signal: AbortSignal.timeout(settings.bridgeRetryMs * 2) }); } catch (e) {
      probe = e instanceof ApiError && e.status > 0 ? { kind: 'http', status: e.status } : { kind: 'network' };
    }
    const next = bridgeAnswer(probe, wentDown);
    if (next.back) return true;
    wentDown = next.wentDown;
  }
  return false;
}

export function useRestart() {
  const [phase, setPhase] = useState<RestartPhase>('idle');
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [kind, setKind] = useState<UpdateKind | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const start = async (kind: UpdateKind, force = false) => {
    setAsking(null);
    setError(null);
    setProgress(null);
    setPhase('idle');
    setKind(kind);
    let p: UpdateProgress;
    try {
      p = await api<UpdateProgress>(`/api/lifecycle/${kind}`, { method: 'POST', body: { force } });
    } catch (e) {
      if (!force && e instanceof ApiError && e.status === 409 && BUSY.test(e.message)) { setAsking({ kind, why: e.message }); return; }
      setPhase('failed');
      setError((e as Error).message);
      return;
    }
    if (p.outcome === 'nothing') { toast({ title: 'Nothing newer in the folder', detail: 'ERZA already runs the code in its folder.' }); return; }
    setProgress(p);
    setPhase('working');
    while (p.outcome === 'running' && live.current) {
      await sleep(settings.operationPollMs);
      p = await api<UpdateProgress>('/api/lifecycle/update', { signal: AbortSignal.timeout(settings.bridgeRetryMs * 2) }).catch((): UpdateProgress => ({ ...p, outcome: 'restarting' }));
      setProgress(p);
    }
    if (p.outcome === 'failed') { setPhase('failed'); setError(p.error); return; }
    setPhase('waiting');
    try { sessionStorage.setItem(MARK, kind); } catch { /* the notice after the reload is a courtesy */ }
    if (await awaitNewBridge(p.restartTimeoutMs + settings.bridgePollMs)) window.location.reload();
    else if (live.current) setPhase('gone');
  };

  return { phase, kind, progress, error, asking, start, dismiss: () => { setAsking(null); if (phase !== 'working' && phase !== 'waiting') { setPhase('idle'); setError(null); } } };
}

// After the reload that follows a restart: say once that it worked, with the commit it runs now.
export function useRestartedNotice(version: VersionStatus | null) {
  const said = useRef(false);
  useEffect(() => {
    if (!version || said.current) return;
    let kind: string | null = null;
    try { kind = sessionStorage.getItem(MARK); sessionStorage.removeItem(MARK); } catch { /* storage blocked */ }
    said.current = true;
    const last = version.lastRestart;
    if (!kind || !last?.ok) return;
    const commit = shortCommit(version.running.commit);
    toast({ title: `ERZA was ${last.kind === 'update' ? 'updated' : 'restarted'}`, detail: commit ? `It runs ${commit}${version.running.subject ? `: ${version.running.subject}` : ''}.` : 'It runs the code in its folder.' });
  }, [version]);
}
