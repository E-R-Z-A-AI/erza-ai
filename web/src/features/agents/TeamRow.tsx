import { ChevronDown, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { StateLook } from '../../shared/status.ts';
import { StateCell } from '../../shared/ui.tsx';

const DOT = { ok: 'bg-ok', bad: 'bg-bad', warn: 'bg-warn', live: 'bg-live', neutral: 'bg-rule-strong' } as const;

export function TeamRow({ icon: Icon, look, name, line, open, fix, children }: { icon: LucideIcon; look: StateLook; name: string; line: ReactNode; open?: boolean; fix?: ReactNode; children: ReactNode }) {
  return (
    <>
      <details open={open || undefined} className="group/t border-t border-rule last:border-b">
        <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 py-3 sm:flex [&::-webkit-details-marker]:hidden">
          <span className="relative row-span-2 grid size-10 shrink-0 place-items-center rounded-full bg-bubble text-ink sm:row-span-1">
            <Icon aria-hidden className="size-5" strokeWidth={1.6} />
            <i aria-hidden className={`absolute -end-px -bottom-px size-[11px] rounded-full border-2 border-ground ${DOT[look.tone]}`} />
          </span>
          <span className="min-w-0 flex-1">
            <strong dir="auto" className="block truncate text-item font-medium text-ink">{name}</strong>
            <span className="block text-meta leading-normal text-muted">{line}</span>
          </span>
          <StateCell size="sm" look={look} className="col-start-2 row-start-2 justify-self-start sm:col-auto sm:row-auto" />
          <span className="row-span-2 inline-flex shrink-0 items-center gap-1.5 rounded-box px-2 py-1.5 text-meta text-muted transition-colors group-hover/t:bg-bubble group-hover/t:text-ink sm:row-span-1">
            Manage<ChevronDown aria-hidden className="size-4 transition-transform duration-(--dur-fact) ease-(--ease) group-open/t:rotate-180 motion-reduce:transition-none" />
          </span>
        </summary>
        <div className="space-y-2 pb-3 ps-[54px] max-sm:ps-0">{children}</div>
      </details>
      {fix}
    </>
  );
}
