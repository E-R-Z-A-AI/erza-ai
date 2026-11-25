import { Globe, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { BrowserSessionsResponse, BrowserSessionView } from '../../../../contracts/browser.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button, HelpLink, HelpTopic } from '../../shared/ui.tsx';
import { listPath } from './api.ts';
import { BrowserSaved } from './BrowserSaved.tsx';
import { LivePanel } from './LivePanel.tsx';
import { SessionList } from './SessionList.tsx';

const LIVE = ['browser-session-changed'] as const;

// Nothing shows while the agent browser is turned off (ACC_BROWSER_ENABLED).
export function BrowserButton({ projectId, sessionId }: { projectId: string; sessionId?: string }) {
  const list = useResource<BrowserSessionsResponse>(listPath(projectId));
  if (!list.data?.enabled) return null;
  return <BrowserEntry projectId={projectId} sessionId={sessionId} data={list.data} reload={list.reload} />;
}

function BrowserEntry({ projectId, sessionId, data, reload }: { projectId: string; sessionId?: string; data: BrowserSessionsResponse; reload: () => Promise<void> }) {
  useLiveRefresh(LIVE, () => void reload());
  const [open, setOpen] = useState(false);
  const mine = data.sessions.find((s) => s.status !== 'closed' && s.owner.kind === 'session' && s.owner.id === sessionId);
  const waiting = data.sessions.some((s) => s.status !== 'closed' && s.pending);
  return (
    <>
      <Button tone="quiet" icon={Globe} aria-haspopup="dialog" onClick={() => setOpen(true)} className="px-2.5">
        <span className="max-sm:sr-only">Browser</span>{mine ? <span className="sr-only"> (this conversation has one open)</span> : null}
        {(mine || waiting) && <span aria-hidden className={waiting ? 'size-2 rounded-full bg-warn' : 'size-2 rounded-full bg-live'} />}
        {waiting && <span className="sr-only"> (waiting for your answer)</span>}
      </Button>
      {open && <BrowserSheet data={data} projectId={projectId} sessionId={sessionId} first={mine ?? null} onChanged={() => void reload()} onClose={() => setOpen(false)} />}
    </>
  );
}

function BrowserSheet({ data, projectId, sessionId, first, onChanged, onClose }: {
  data: BrowserSessionsResponse; projectId: string; sessionId?: string; first: BrowserSessionView | null; onChanged: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [picked, setPicked] = useState<BrowserSessionView | null>(first ?? data.sessions.find((s) => s.status !== 'closed') ?? null);
  useEffect(() => { const el = ref.current; if (el && !el.open) el.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}
      className="m-auto max-h-[calc(100dvh-1rem)] w-[min(80rem,calc(100vw-1rem))] surface rounded-[18px] p-0 text-ink shadow-pop backdrop:bg-black/50">
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <h2 id={titleId} className="min-w-0 text-heading font-semibold">Agent browser</h2>
          <span className="flex-1" onClickCapture={() => ref.current?.close()}><HelpTopic.Provider value="browser"><HelpLink /></HelpTopic.Provider></span>
          <Button tone="quiet" icon={X} aria-label="Close the browser view" onClick={() => ref.current?.close()} className="min-h-[44px] min-w-[44px] px-2" />
        </div>
        <SessionList data={data} projectId={projectId} sessionId={sessionId} selected={picked?.id ?? null} onSelect={setPicked} onChanged={onChanged} />
        {picked && <LivePanel key={picked.id} initial={picked} onLeave={() => ref.current?.close()} />}
        <BrowserSaved projectId={projectId} />
      </div>
    </dialog>
  );
}
