import type { CSSProperties } from 'react';
import type { CreatorEntry } from './catalog.ts';

export const HINT_ID = 'step-menu-hint';

export function StepItem({ entry, onPick, onHint, tag }: { entry: CreatorEntry; onPick: (e: CreatorEntry) => void; onHint: (e: CreatorEntry | null) => void; tag?: boolean }) {
  const Icon = entry.icon;
  return (
    <button type="button" data-entry data-step={entry.kind === 'step' ? entry.type : undefined} data-preset={entry.preset?.id} title={entry.hint} aria-describedby={HINT_ID}
      onClick={() => onPick(entry)} onMouseEnter={() => onHint(entry)} onMouseLeave={() => onHint(null)} onFocus={() => onHint(entry)} onBlur={() => onHint(null)}
      className="flex min-h-9 min-w-0 items-center py-1 gap-2 rounded-box px-1.5 text-start text-body text-ink hover:bg-sunk focus-visible:bg-sunk">
      <span style={{ '--cat': entry.group.tint } as CSSProperties} className="cat-chip grid size-6 shrink-0 place-items-center rounded-cell"><Icon aria-hidden className="size-3.5" /></span>
      <span className="min-w-0 break-words">{entry.name}{tag && <span className="ms-1.5 text-note text-faint">{entry.service ?? entry.group.title}</span>}</span>
      {tag && entry.preset?.connect && !entry.preset.connect.connected && <span className="ms-auto shrink-0 text-note text-faint">not connected</span>}
    </button>
  );
}
