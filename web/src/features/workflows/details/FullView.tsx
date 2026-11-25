import { X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { Button } from '../../../shared/ui.tsx';

// A native modal: focus stays inside, Escape closes it, and focus goes back to what opened it.
export function FullView({ title, type, icon: Icon, tint, onClose, children }: { title: string; type: string; icon: LucideIcon; tint: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const el = ref.current; if (el && !el.open) el.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="m-auto flex h-[min(48rem,calc(100dvh-1.5rem))] w-[min(84rem,calc(100vw-1.5rem))] max-w-none flex-col overflow-hidden surface rounded-panel p-0 text-ink shadow-pop backdrop:bg-black/50 max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:rounded-none">
      <header className="flex items-center gap-3 border-b border-rule px-4 py-3">
        <span style={{ '--cat': tint } as CSSProperties} className="cat-chip grid size-8 shrink-0 place-items-center rounded-box"><Icon aria-hidden className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="truncate text-heading font-semibold">{title}</h2>
          <p className="truncate text-note text-muted">{type}</p>
        </div>
        <Button tone="quiet" icon={X} aria-label="Close the full view" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
