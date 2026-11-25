import { MessageSquarePlus } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { selectedIn } from './selection.ts';

// A small "Comment" button by the end of a selection inside the file, the pointer twin of the C key.
export function SelectionButton({ root, enabled, onComment }: { root: RefObject<HTMLElement | null>; enabled: boolean; onComment: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!enabled) { setAt(null); return; }
    const update = () => {
      const el = root.current;
      const sel = window.getSelection();
      if (!el || !sel || !selectedIn(el)) { setAt(null); return; }
      const rects = sel.getRangeAt(0).getClientRects();
      const last = rects[rects.length - 1];
      if (last) setAt({ x: Math.min(last.right, window.innerWidth - 140), y: Math.min(last.bottom + 6, window.innerHeight - 48) });
    };
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', update, true);
    return () => { document.removeEventListener('selectionchange', update); window.removeEventListener('scroll', update, true); };
  }, [root, enabled]);
  if (!at) return null;
  return (
    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onComment} style={{ left: at.x, top: at.y }}
      className="fade-in fixed z-40 inline-flex h-8 items-center gap-1.5 rounded-box border border-rule-strong bg-paper px-2.5 text-body font-medium text-ink shadow-pop hover:bg-raised">
      <MessageSquarePlus aria-hidden className="size-4 text-live" />Comment<kbd className="ms-1 rounded-cell border border-rule px-1 text-label text-faint">C</kbd>
    </button>
  );
}
