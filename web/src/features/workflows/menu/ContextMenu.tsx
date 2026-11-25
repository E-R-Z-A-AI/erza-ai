import type { LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../../../shared/ui.tsx';

export interface MenuItem { key: string; label: string; icon?: LucideIcon; hint?: string; danger?: boolean; disabled?: boolean; run: () => void }

const EDGE_GAP = 8;

export function ContextMenu({ at, items, label, onClose }: { at: { x: number; y: number }; items: MenuItem[]; label: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const opener = useRef<Element | null>(document.activeElement);
  const live = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setPos({ x: Math.max(EDGE_GAP, Math.min(at.x, window.innerWidth - el.offsetWidth - EDGE_GAP)), y: Math.max(EDGE_GAP, Math.min(at.y, window.innerHeight - el.offsetHeight - EDGE_GAP)) });
    live()[0]?.focus();
  }, [at.x, at.y]);

  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('blur', onClose); window.removeEventListener('resize', onClose); };
  }, [onClose]);

  useEffect(() => () => { if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true }); }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = live();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length]?.focus(); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Tab') { e.preventDefault(); onClose(); }
    else return;
    e.stopPropagation();
  };

  return createPortal(
    <div ref={box} role="menu" aria-label={label} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()} style={{ left: pos.x, top: pos.y }}
      className="pop-in fixed z-50 min-w-48 rounded-panel border border-rule-strong bg-paper p-1 text-ink shadow-pop">
      {items.map((it) => (
        <button key={it.key} type="button" role="menuitem" tabIndex={-1} disabled={it.disabled} data-menu={it.key} onClick={() => { onClose(); it.run(); }}
          className={cx('flex w-full items-center gap-2 rounded-box px-2.5 py-1.5 text-start text-body focus:outline-none enabled:hover:bg-sunk enabled:focus-visible:bg-sunk disabled:text-faint', it.danger && 'text-bad')}>
          {it.icon ? <it.icon aria-hidden className="size-4 shrink-0" /> : <span className="size-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{it.label}</span>
          {it.hint && <kbd className="ms-3 font-sans text-note text-faint">{it.hint}</kbd>}
        </button>
      ))}
    </div>,
    document.body,
  );
}
