import { useState, type FocusEvent, type MouseEvent } from 'react';

interface Tip { label: string; top: number; edge: number }

// Fixed to the window, because the rail's scroller would clip a tip that reaches beyond its width.
export function useRailTip(enabled: boolean) {
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (label: string) => (e: MouseEvent | FocusEvent) => {
    if (!enabled) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const rtl = getComputedStyle(e.currentTarget as HTMLElement).direction === 'rtl';
    setTip({ label, top: r.top + r.height / 2, edge: rtl ? window.innerWidth - r.left : r.right });
  };
  const hide = () => setTip(null);
  const bind = (label: string) => ({ onMouseEnter: show(label), onFocus: show(label), onMouseLeave: hide, onBlur: hide });
  return { tip: enabled ? tip : null, bind };
}

export function RailTip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <span role="tooltip" className="pointer-events-none fixed z-30 -translate-y-1/2 rounded-box bg-bubble-hi px-2.5 py-1 text-meta whitespace-nowrap text-rail-ink shadow-pop"
      style={{ top: tip.top, insetInlineStart: tip.edge + 10 }}>{tip.label}</span>
  );
}
