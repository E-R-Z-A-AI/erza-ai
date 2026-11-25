import { PauseCircle, PlayCircle } from 'lucide-react';
import type { BackgroundResponse } from '../../../../contracts/background.ts';
import { Button } from '../../shared/ui.tsx';
import { usd } from './words.ts';

export function BackgroundSpend({ data, onPause, busy }: { data: BackgroundResponse; onPause: (paused: boolean) => void; busy: boolean }) {
  const { spend, reserveUsd, setting } = data;
  const share = spend.capUsd && spend.capUsd > 0 ? Math.min(100, Math.round((spend.spentUsd / spend.capUsd) * 100)) : null;
  return (
    <div className="space-y-2 border-t border-rule px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-item text-ink">Spent this month ({spend.month}): <span className="font-semibold">{usd(spend.spentUsd)}</span>{spend.capUsd !== null ? ` of ${usd(spend.capUsd)}` : ', no cap set'}</div>
          <p className="text-meta text-muted">A run whose model reports no price counts as {usd(reserveUsd)}, so the cap still holds.</p>
        </div>
        <Button icon={setting.paused ? PlayCircle : PauseCircle} tone={setting.paused ? 'safe' : 'default'} busy={busy} onClick={() => onPause(!setting.paused)}>
          {setting.paused ? 'Resume background work' : 'Pause background work'}
        </Button>
      </div>
      {share !== null && (
        <div role="progressbar" aria-label="Share of the monthly cap spent" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} className="h-1.5 overflow-hidden rounded-full bg-sunk">
          <div className={share >= 100 ? 'h-full bg-bad' : 'h-full bg-live'} style={{ width: `${share}%` }} />
        </div>
      )}
      {setting.paused && <p role="status" className="text-meta text-warn">Paused: nothing new starts until you resume.</p>}
    </div>
  );
}
