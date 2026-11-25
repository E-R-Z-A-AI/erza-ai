import { ArrowLeft, ArrowRight, Plus, RotateCw, X } from 'lucide-react';
import { useState } from 'react';
import type { BrowserSessionView, BrowserTabRequest } from '../../../../contracts/browser.ts';
import { Bidi, Button, INPUT, cx } from '../../shared/ui.tsx';

type TabAction = BrowserTabRequest['action'];

const ICON_BUTTON = 'min-h-[44px] min-w-[44px] px-2';

// The tabs and the address bar; changing them needs the browser in the person's hands.
export function TabStrip({ session: s, driving, busy, onTab }: { session: BrowserSessionView; driving: boolean; busy: boolean; onTab: (action: TabAction, tabId?: string, url?: string) => Promise<boolean> }) {
  const active = s.tabs.find((t) => t.active) ?? s.tabs[0];
  const [address, setAddress] = useState<string | null>(null);
  const off = !driving || busy;
  return (
    <div className="space-y-2">
      <ul aria-label="Tabs" className="flex gap-1 overflow-x-auto pb-1">
        {s.tabs.map((t) => (
          <li key={t.tabId} className={cx('flex max-w-60 min-w-0 shrink-0 items-center rounded-box border', t.active ? 'border-live/50 bg-bubble-hi' : 'border-rule bg-sunk')}>
            <button type="button" aria-current={t.active ? 'page' : undefined} disabled={off || t.active} onClick={() => void onTab('activate', t.tabId)}
              title={t.url} className="min-h-[44px] min-w-0 truncate px-3 text-start text-meta disabled:cursor-default">
              <Bidi>{t.title || t.url || 'New tab'}</Bidi>
            </button>
            {driving && <button type="button" aria-label={`Close tab ${t.title || t.url}`} disabled={off} onClick={() => void onTab('close', t.tabId)}
              className="grid size-[44px] shrink-0 place-items-center text-muted hover:text-ink"><X aria-hidden className="size-4" /></button>}
          </li>
        ))}
        {driving && <li className="shrink-0"><Button tone="quiet" icon={Plus} aria-label="Open a new tab" disabled={off} onClick={() => void onTab('open')} className={ICON_BUTTON} /></li>}
      </ul>
      <form className="flex flex-wrap items-center gap-1" aria-label="Address"
        onSubmit={async (e) => { e.preventDefault(); if (address?.trim() && active && await onTab('navigate', active.tabId, address.trim())) setAddress(null); }}>
        {driving && <>
          <Button tone="quiet" icon={ArrowLeft} aria-label="Back" disabled={off} onClick={() => void onTab('back', active?.tabId)} className={ICON_BUTTON} />
          <Button tone="quiet" icon={ArrowRight} aria-label="Forward" disabled={off} onClick={() => void onTab('forward', active?.tabId)} className={ICON_BUTTON} />
          <Button tone="quiet" icon={RotateCw} aria-label="Reload" disabled={off} onClick={() => void onTab('reload', active?.tabId)} className={ICON_BUTTON} />
        </>}
        <input aria-label="Page address" dir="ltr" readOnly={!driving} value={address ?? active?.url ?? ''} onChange={(e) => setAddress(e.target.value)}
          onBlur={() => { if (address === active?.url) setAddress(null); }} className={cx(INPUT, 'h-[44px] min-w-[min(100%,14rem)] flex-1 font-mono text-meta')} />
        {driving && <Button type="submit" disabled={off || !address?.trim()} className="min-h-[44px]">Go</Button>}
      </form>
    </div>
  );
}
