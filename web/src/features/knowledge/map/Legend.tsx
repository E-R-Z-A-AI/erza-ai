import type { KnowledgeEdgeKind } from '../../../../../contracts/api.ts';
import { cx } from '../../../shared/ui.tsx';
import { LINK, LINK_KINDS } from './look.ts';

const CHIP = 'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-meta transition-colors';
const chipTone = (on: boolean, empty: boolean) => cx(on ? 'border-rule-strong bg-paper text-ink hover:border-muted' : 'border-dashed border-rule-strong text-faint line-through decoration-faint/60 hover:text-muted', empty && 'opacity-60');

// The key to the lines, and their filter: each kind hides or shows in the picture and the list alike.
export function Legend({ links, shownLinks, onLink }: {
  links: Record<KnowledgeEdgeKind, number>; shownLinks: ReadonlySet<KnowledgeEdgeKind>; onLink: (kind: KnowledgeEdgeKind) => void;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-3 border-t border-rule px-4 py-3">
      <div role="group" aria-label="Kinds of connection: press to hide or show" className="flex flex-wrap items-center gap-1.5">
        <span className="me-1 text-caption text-muted">Connections</span>
        {LINK_KINDS.map((kind) => {
          const on = shownLinks.has(kind);
          return (
            <button key={kind} type="button" aria-pressed={on} onClick={() => onLink(kind)} title={LINK[kind].hint} className={cx(CHIP, chipTone(on, links[kind] === 0))}>
              <svg aria-hidden width={22} height={6}><line x1={1} y1={3} x2={21} y2={3} stroke={on ? LINK[kind].colour : 'var(--faint)'} strokeWidth={2} strokeDasharray={LINK[kind].dash} strokeLinecap="round" /></svg>
              {LINK[kind].label} <span className="text-faint tabular-nums">{links[kind]}</span>
            </button>
          );
        })}
        <span className="ms-1 text-meta text-faint">Point at a part to see its connections with the others</span>
      </div>
    </div>
  );
}
