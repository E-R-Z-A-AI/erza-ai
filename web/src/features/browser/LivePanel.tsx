import { useRef, useState } from 'react';
import type { BrowserInputEvent, BrowserSessionView, BrowserTabRequest } from '../../../../contracts/browser.ts';
import { ApiError } from '../../shared/api.ts';
import { toastError } from '../../shared/toast.tsx';
import { Bidi, Notice } from '../../shared/ui.tsx';
import { ActionLog } from './ActionLog.tsx';
import { browserApi } from './api.ts';
import { Downloads } from './Downloads.tsx';
import { ControlBar, type ControlAction } from './ControlBar.tsx';
import { PendingCard } from './PendingCard.tsx';
import { ReturnDialog } from './ReturnDialog.tsx';
import { Screen } from './Screen.tsx';
import { TabStrip } from './TabStrip.tsx';
import { CLOSE_TEXT, earlierDomains, offeredDomains } from './text.ts';
import { useBrowserStream } from './useBrowserStream.ts';

// One browser, live: the picture, who drives it, its tabs, a question it waits on, and what happened in it.
export function LivePanel({ initial, onLeave }: { initial: BrowserSessionView; onLeave?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { session: s, closed, frame, setSession } = useBrowserStream(initial.id, canvas, initial);
  const [busy, setBusy] = useState<ControlAction | null>(null);
  const [tabBusy, setTabBusy] = useState(false);
  const [returning, setReturning] = useState<string[] | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const driving = !closed && s.status === 'open' && s.controller === 'person' && s.mayControl;

  // A 409 means the page saw an old epoch: read the current state and let the person try again.
  const stale = async (e: unknown) => {
    if (e instanceof ApiError && e.status === 409) { setSession(await browserApi.get(s.id).catch(() => s)); return true; }
    return false;
  };

  const control = async (action: ControlAction, allowDomains?: string[], askDomains?: string[]) => {
    setBusy(action);
    try {
      setSession(await browserApi.control(s.id, { action, epoch: s.epoch, ...(allowDomains?.length ? { allowDomains } : {}), ...(askDomains?.length ? { askDomains } : {}) }));
      setReturning(null);
    } catch (e) {
      if (await stale(e)) { setReturning(null); setRefusal('Someone changed who drives the browser just now. Look again and try once more.'); }
      else toastError('The browser did not change hands', e);
    } finally { setBusy(null); }
  };
  const onAction = (a: ControlAction) => {
    setRefusal(null);
    const offered = a === 'return' ? offeredDomains(s) : [];
    if (offered.length) setReturning(offered); else void control(a);
  };

  const onTab = async (action: BrowserTabRequest['action'], tabId?: string, url?: string) => {
    setTabBusy(true);
    setRefusal(null);
    try {
      setSession(await browserApi.tabs(s.id, { action, epoch: s.epoch, ...(tabId ? { tabId } : {}), ...(url ? { url } : {}) }));
      return true;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 422 || e.status === 403)) setRefusal((e as Error).message);
      else if (!(await stale(e))) toastError('The tab did not change', e);
      return false;
    } finally { setTabBusy(false); }
  };

  const latest = useRef(s);
  latest.current = s;
  const send = (events: BrowserInputEvent[]) => {
    const now = latest.current;
    const tab = now.tabs.find((t) => t.active) ?? now.tabs[0];
    if (!tab) return;
    void browserApi.input(now.id, now.epoch, tab.tabId, events).catch(async (e: unknown) => { if (!(await stale(e))) toastError('The page did not get your input', e); });
  };

  const page = frame ?? s.viewport;
  const signedEarlier = earlierDomains(s);
  const signedHere = s.authorityDomains.filter((d) => !signedEarlier.includes(d));
  return (
    <section aria-label="Agent browser" className="space-y-3">
      <ControlBar session={s} busy={busy} onAction={onAction} />
      {refusal && <Notice tone="warn" title={refusal} />}
      {s.refusals.map((r) => (
        <Notice key={r.host} tone="warn" title={`The browser was stopped from opening ${r.host}`}>
          <Bidi>{r.why}</Bidi>
          {r.listable && <> If you trust it, add it with its port under <a className="underline" href={`#/project-settings/${encodeURIComponent(s.projectId)}`}>this project's settings</a>, in Workflow steps on your network, then open it again.</>}
        </Notice>
      ))}
      {s.profile && <p className="text-meta text-muted">Using the saved profile <Bidi>{s.profile.name}</Bidi>. Its sign-ins are saved when this browser closes.</p>}
      {s.signingIn && <Notice tone="neutral" title="ERZA is typing a saved sign-in.">The picture pauses until it is done.</Notice>}
      <PendingCard session={s} onLeave={onLeave} />
      {closed
        ? <Notice tone="neutral" title={CLOSE_TEXT[closed]} />
        : <>
            <TabStrip session={s} driving={driving} busy={tabBusy} onTab={onTab} />
            <Screen canvas={canvas} driving={driving} page={page} hasFrame={frame !== null} send={send}
              label={driving ? 'The page you are using' : `The page the agent is on: ${s.tabs.find((t) => t.active)?.title ?? ''}`} />
          </>}
      <Downloads files={s.files ?? []} />
      <SignedIn here={signedHere} earlier={signedEarlier} />
      <ActionLog id={s.id} />
      {returning && <ReturnDialog domains={returning} earlier={signedEarlier} busy={busy === 'return'} onCancel={() => setReturning(null)} onReturn={(allow) => void control('return', allow, returning.filter((d) => !allow.includes(d)))} />}
    </section>
  );
}

// Sites open in a tab are named; the rest (a Windows sign-in, say) fold away, so they do not crowd out the one that matters.
function SignedIn({ here, earlier }: { here: string[]; earlier: string[] }) {
  const n = earlier.length;
  return (
    <div className="text-meta text-muted">
      {here.length > 0 && <p>Signed in on <span dir="ltr">{here.join(', ')}</span>: the agent asks before it acts there.</p>}
      {n > 0 && (
        <details>
          <summary className="min-h-[44px] cursor-pointer py-2">{here.length ? `${n} more signed-in site${n === 1 ? '' : 's'}` : `${n} site${n === 1 ? ' was' : 's were'} already signed in when this browser started: the agent asks before it acts there`}</summary>
          <p dir="ltr">{earlier.join(', ')}</p>
        </details>
      )}
    </div>
  );
}
