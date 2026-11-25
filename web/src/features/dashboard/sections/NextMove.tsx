import { ArrowRight, Compass } from 'lucide-react';
import { Bidi, Button } from '../../../shared/ui.tsx';
import type { NextMove as Move } from '../nextMove.ts';

export function NextMove({ move, onGo }: { move: Move; onGo: (view: string, projectId?: string | null) => void }) {
  return (
    <section aria-label="Next move" className="flex flex-col gap-4 surface rounded-panel p-5 shadow-card sm:flex-row sm:items-center">
      <Compass aria-hidden className="size-5 shrink-0 text-live max-sm:hidden" />
      <div className="min-w-0 flex-1">
        <h2 className="text-title font-semibold text-ink"><span className="text-muted">Next move: </span>{move.title}</h2>
        {move.why && <Bidi as="p" className="mt-1 line-clamp-2 max-w-[80ch] text-body text-muted">{move.why}</Bidi>}
      </div>
      <Button tone="primary" size="lg" icon={ArrowRight} onClick={() => onGo(move.fix.view, move.fix.projectId)} className="shrink-0">{move.fix.label}</Button>
    </section>
  );
}
