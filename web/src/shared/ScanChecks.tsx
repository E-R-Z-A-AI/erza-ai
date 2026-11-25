import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { isHiddenFinding, type ScanFinding } from '../../../contracts/api.ts';
import { cx } from './ui.tsx';

type Check = ScanFinding & { path?: string };
const WHAT: Record<ScanFinding['kind'], string> = {
  tags: 'Hidden characters', bidi: 'Hidden characters', invisible: 'Hidden characters',
  steering: 'Text that tries to redirect an agent', homoglyph: 'Look-alike letters', unchecked: 'Not fully checked',
};

// strong: hidden characters an agent would read in a file the person approves by reading it, such as a fetched SKILL.md.
export function ScanChecks({ checks, strong }: { checks: Check[]; strong?: (c: Check) => boolean }) {
  if (!checks.length) return null;
  return (
    <ul className="space-y-1" aria-label="Text check">
      {checks.map((c) => {
        const hidden = isHiddenFinding(c);
        const loud = hidden && strong?.(c) === true;
        const Icon = hidden ? ShieldAlert : c.kind === 'steering' ? AlertTriangle : Info;
        return (
          <li key={`${c.path ?? ''}:${c.kind}:${c.at}`} className={cx('flex gap-2 rounded-box px-2 py-1.5 text-note', loud ? 'bg-bad-soft' : (hidden || c.kind === 'steering') && 'bg-warn-soft')}>
            <Icon aria-hidden className={cx('mt-0.5 size-4 shrink-0', loud ? 'text-bad' : hidden || c.kind === 'steering' ? 'text-warn' : 'text-muted')} />
            <div className="min-w-0">
              <span className={cx('font-medium', loud && 'text-bad')}>Check: {WHAT[c.kind]}{c.count > 1 && ` (${c.count})`}</span>
              {c.path && <> in <span className="font-mono break-all">{c.path}</span></>} at line {c.line}.{' '}
              <span className="text-muted">
                {c.reason}
                {loud && ' An agent would read them; reading the file, you would not see them.'}
                {c.kind === 'steering' && ' This is a phrase check: a reason to look, not a verdict.'}
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
