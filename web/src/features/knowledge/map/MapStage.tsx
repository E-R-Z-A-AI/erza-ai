import { Minus, Plus } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Button } from '../../../shared/ui.tsx';
import { type Size, useSize, useViewport, type View } from './useViewport.ts';

// The picture's frame: sized by its box, zoomed and panned by hand, with the controls and what they do always in sight.
export function MapStage({ label, reset, header, children }: {
  label: string; reset: string; header: ReactNode;
  children: (frame: { size: Size; view: View; dragged: { current: boolean } }) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const { view, dragged, handlers, zoomIn, zoomOut } = useViewport(box, size, reset);
  const tool = 'px-2! disabled:border-transparent! disabled:bg-transparent!';
  return (
    <div className="min-w-0">
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-3 py-1.5">
        <div className="min-w-0 flex-1">{header}</div>
        <div role="toolbar" aria-label="Picture controls" className="flex items-center gap-0.5 max-md:hidden">
          <Button tone="quiet" icon={Plus} aria-label="Zoom in" title="Zoom in" onClick={zoomIn} className={tool} />
          <Button tone="quiet" icon={Minus} aria-label="Zoom out" title="Zoom out" onClick={zoomOut} disabled={view.k <= 1} className={tool} />
        </div>
      </div>
      <div ref={box} role="img" aria-label={label} {...handlers}
        className="relative h-[clamp(340px,62vh,700px)] overflow-hidden bg-sunk select-none max-md:hidden"
        style={{ touchAction: view.k > 1 ? 'none' : 'pan-y', cursor: view.k > 1 ? 'grab' : undefined }}>
        {size.w > 0 && children({ size, view, dragged })}
      </div>
      <p className="border-t border-rule px-3 py-1.5 text-label text-faint max-md:hidden">
        Click to open · Drag to move when zoomed · <kbd className="font-sans text-muted">Ctrl</kbd> + scroll or pinch to zoom · <kbd className="font-sans text-muted">Esc</kbd> goes back
      </p>
    </div>
  );
}
