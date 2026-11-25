import { RotateCcw, Unplug } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../shared/api.ts';
import { settings } from '../shared/settings.ts';
import { toast } from '../shared/toast.tsx';
import { Button } from '../shared/ui.tsx';
import { pageIsStale } from './pageVersion.ts';

type Link = 'up' | 'down' | 'restarted' | 'updated';

// Watches the bridge on its own: says plainly when it is gone, and reconnects without a reload when it comes back.
export function BridgeBanner({ onBack }: { onBack: () => void }) {
  const [link, setLink] = useState<Link>('up');
  const back = useRef(onBack);
  back.current = onBack;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let state: Link = 'up';
    const check = async () => {
      clearTimeout(timer);
      let now: Link = 'up';
      try { await api('/api/health?ping=1'); } catch (e) {
        // 401: the browser's pairing expired or was lost.
        now = e instanceof ApiError && e.status === 0 ? 'down' : e instanceof ApiError && e.status === 401 ? 'restarted' : state;
      }
      if (now === 'up' && (state === 'updated' || await pageIsStale())) now = 'updated';
      else if (state === 'down' && now === 'up') { back.current(); toast({ title: 'Connected to the bridge again' }); }
      state = now;
      setLink(now);
      timer = setTimeout(check, now === 'down' ? settings.bridgeRetryMs : settings.bridgePollMs);
    };
    const soon = () => { if (document.visibilityState === 'visible') void check(); };
    timer = setTimeout(check, settings.bridgePollMs);
    window.addEventListener('online', soon);
    document.addEventListener('visibilitychange', soon);
    return () => { clearTimeout(timer); window.removeEventListener('online', soon); document.removeEventListener('visibilitychange', soon); };
  }, []);

  if (link === 'up') return null;
  return (
    <div role="alert" className="fade-in sticky top-(--topbar-h) z-20 flex flex-wrap items-center gap-x-3 gap-y-2 bg-bubble px-4 py-2.5 text-body text-ink lg:top-0 lg:px-10">
      <Unplug aria-hidden className="size-4 shrink-0 text-bad" />
      {link === 'updated' ? (
        <>
          <span className="min-w-0 flex-1"><span className="font-semibold text-bad">ERZA was updated.</span> Reload to use the new version; this page still runs the old one, so some screens may not open. Unsent messages are kept.</span>
          <Button icon={RotateCcw} onClick={() => window.location.reload()}>Reload</Button>
        </>
      ) : link === 'down' ? (
        <span className="min-w-0 flex-1"><span className="font-semibold text-bad">ERZA's bridge is not answering.</span> Start it again with <kbd className="rounded-[5px] bg-bubble-hi px-1.5">npm start</kbd> in the ERZA folder; this page reconnects by itself.</span>
      ) : (
        <>
          <span className="min-w-0 flex-1"><span className="font-semibold text-bad">This browser is no longer paired.</span> Run <kbd className="rounded-[5px] bg-bubble-hi px-1.5">erza open</kbd> in a terminal to pair it again; unsent messages are kept.</span>
          <Button icon={RotateCcw} onClick={() => window.location.reload()}>Reload</Button>
        </>
      )}
    </div>
  );
}
