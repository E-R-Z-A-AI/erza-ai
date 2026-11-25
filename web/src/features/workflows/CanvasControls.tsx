import { useReactFlow, useStore } from '@xyflow/react';
import { Maximize, Minus, Network, Plus, StickyNote } from 'lucide-react';
import { settings } from '../../shared/settings.ts';
import { Button, cx } from '../../shared/ui.tsx';

export function CanvasControls({ onTidy, onFit, onNote, hideOnPhone }: { hideOnPhone?: boolean; onTidy: (() => void) | null; onFit: () => void; onNote: (() => void) | null }) {
  const rf = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  const by = (factor: number) => void rf.zoomTo(zoom * factor);
  return (
    <div className={cx('absolute start-3 bottom-3 z-10 flex items-center gap-0.5 rounded-box border border-rule-strong bg-paper p-0.5 shadow-card', hideOnPhone && 'max-lg:hidden')}>
      <Button tone="quiet" icon={Minus} aria-label="Zoom out" disabled={zoom <= settings.builderZoomMin + 0.001} onClick={() => by(1 / settings.builderZoomStep)} />
      <span role="status" aria-label="Zoom level" className="min-w-11 text-center text-note tabular-nums text-muted">{Math.round(zoom * 100)}%</span>
      <Button tone="quiet" icon={Plus} aria-label="Zoom in" disabled={zoom >= settings.builderZoomMax - 0.001} onClick={() => by(settings.builderZoomStep)} />
      <Button tone="quiet" icon={Maximize} aria-label="Fit to view" onClick={onFit} />
      {onTidy && <Button tone="quiet" icon={Network} aria-label="Tidy up" onClick={onTidy}><span className="max-sm:hidden">Tidy up</span></Button>}
      {onNote && <Button tone="quiet" icon={StickyNote} aria-label="Add a note" onClick={onNote}><span className="max-sm:hidden">Note</span></Button>}
    </div>
  );
}
