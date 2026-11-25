import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { BrandMark } from '../../../shared/BrandMark.tsx';
import { categoryLabel } from '../../connections/index.ts';
import type { CreatorEntry } from './catalog.ts';
import { StepItem } from './StepItem.tsx';

interface Props { entries: CreatorEntry[]; app: string | null; onApp: (name: string | null) => void; onPick: (e: CreatorEntry) => void; onHint: (e: CreatorEntry | null) => void }

const unconnected = (list: CreatorEntry[]) => list.some((e) => e.preset?.connect && !e.preset.connect.connected);

export function AppsView({ entries, app, onApp, onPick, onHint }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<string | null>(null);
  const plain = entries.filter((e) => !e.service);
  const names = [...new Set(entries.flatMap((e) => (e.service ? [e.service] : [])))].sort((a, b) => a.localeCompare(b));
  const kindOf = (name: string) => entries.find((e) => e.service === name)?.preset?.category ?? 'other';
  const kinds = [...new Set(names.map(kindOf))].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (app) el.querySelector<HTMLElement>('[data-back]')?.focus();
    else if (back.current) { [...el.querySelectorAll<HTMLElement>('[data-app]')].find((t) => t.dataset.app === back.current)?.focus(); back.current = null; }
  }, [app]);

  if (app) {
    const mine = entries.filter((e) => e.service === app);
    return (
      <div ref={root} data-group="app" role="group" aria-label={app} className="space-y-1">
        <button type="button" data-entry data-back onClick={() => { back.current = app; onApp(null); }}
          className="flex h-9 w-full items-center gap-2 rounded-box px-1.5 text-start text-body font-medium text-ink hover:bg-sunk focus-visible:bg-sunk">
          <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
          <span className="sr-only">Back to apps, </span>
          <BrandMark brand={mine[0]?.preset?.brand} name={app} className="size-5" />{app}
          {unconnected(mine) && <span className="ms-auto text-note font-normal text-faint">not connected yet</span>}
        </button>
        <div className="grid grid-cols-1 gap-x-1">{mine.map((e) => <StepItem key={e.key} entry={e} onPick={onPick} onHint={onHint} />)}</div>
      </div>
    );
  }
  return (
    <div ref={root} data-group="tools" className="space-y-2">
      {plain.length > 0 && <div className="grid grid-cols-2 gap-x-1">{plain.map((e) => <StepItem key={e.key} entry={e} onPick={onPick} onHint={onHint} />)}</div>}
      {kinds.map((kind) => (
        <div key={kind} role="group" aria-label={categoryLabel(kind)} className="space-y-1">
          <h4 className="px-1.5 text-label font-medium text-muted">{categoryLabel(kind)}</h4>
          <div className="grid grid-cols-3 gap-1.5">
          {names.filter((n) => kindOf(n) === kind).map((n) => {
            const mine = entries.filter((e) => e.service === n);
            return (
              <button key={n} type="button" data-entry data-app={n} onClick={() => onApp(n)}
                className="flex min-w-0 flex-col items-center gap-1 rounded-box border border-rule p-2 text-center hover:bg-sunk focus-visible:bg-sunk">
                <BrandMark brand={mine[0]?.preset?.brand} name={n} className="size-8" />
                <span className="w-full truncate text-body text-ink">{n}</span>
                <span className="text-note text-faint">{unconnected(mine) ? 'not connected yet' : `${mine.length} ${mine.length === 1 ? 'step' : 'steps'}`}</span>
              </button>
            );
          })}
          </div>
        </div>
      ))}
    </div>
  );
}
