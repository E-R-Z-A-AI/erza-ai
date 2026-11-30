import { useEffect, useRef } from 'react';
import { settings } from '../../shared/settings.ts';

export type BoardView = 'board' | 'list' | 'table';
const VIEW_KEYS: Record<string, BoardView> = { b: 'board', l: 'list', t: 'table' };

const typing = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};

// j and k walk the cards, Enter opens one, n starts a new card, g then b, l or t picks the view; none of them fire while typing.
export function useBoardShortcuts({ ids, cursor, setCursor, open, close, openId, setView, search }: {
  ids: string[]; cursor: string | null; setCursor: (id: string | null) => void; open: (id: string) => void; close: () => void; openId: string | null; setView: (v: BoardView) => void; search: () => void;
}) {
  const state = useRef({ ids, cursor, open, close, openId, setCursor, setView, search });
  state.current = { ids, cursor, open, close, openId, setCursor, setView, search };
  const chord = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const focusCard = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card-open="${CSS.escape(id)}"]`)?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const s = state.current;
      if (chord.current) {
        clearTimeout(chord.current); chord.current = null;
        const view = VIEW_KEYS[e.key.toLowerCase()];
        if (view) { e.preventDefault(); s.setView(view); }
        return;
      }
      if (e.key === 'g') { chord.current = setTimeout(() => { chord.current = null; }, settings.boardChordMs); return; }
      if (e.key === '/' && !document.querySelector('main input[data-search]')) { e.preventDefault(); s.search(); return; }
      if (e.key === 'n') { const box = document.querySelector<HTMLInputElement>('main input[data-new-card]'); if (box) { e.preventDefault(); box.focus(); } return; }
      if (e.key === 'Escape' && s.openId) { s.close(); return; }
      if (e.key === 'Enter' && e.target === document.body && s.cursor) { e.preventDefault(); s.open(s.cursor); return; }
      if ((e.key === 'j' || e.key === 'k') && s.ids.length) {
        e.preventDefault();
        const at = s.cursor ? s.ids.indexOf(s.cursor) : -1;
        const next = s.ids[Math.max(0, Math.min(s.ids.length - 1, at + (e.key === 'j' ? 1 : -1)))];
        s.setCursor(next);
        focusCard(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); if (chord.current) clearTimeout(chord.current); };
  }, []);
}
