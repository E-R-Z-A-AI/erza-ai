import { Lock } from 'lucide-react';
import type { ScopeLevel } from '../../../contracts/api.ts';
import { cx } from './ui.tsx';

const WORDS: Record<ScopeLevel, string> = { default: 'Built in', company: 'Set by your company', personal: 'Your default', project: 'Set for this project', persona: 'Set for this persona' };

export function SourceChip({ from, lockedBy }: { from: ScopeLevel; lockedBy?: ScopeLevel }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-label font-medium', from === 'project' || from === 'persona' ? 'bg-bubble-hi text-ink' : 'bg-sunk text-muted')}>
      {lockedBy && <Lock aria-hidden className="size-3" />}
      {WORDS[from]}
      {lockedBy && <span className="sr-only">, locked</span>}
    </span>
  );
}
