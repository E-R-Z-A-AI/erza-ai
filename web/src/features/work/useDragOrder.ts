import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { BoardCardRow, CardStatus } from '../../../../contracts/board.ts';
import { dropProblem, statusFor, type ColumnDef } from './columns.ts';

export interface DragColumn { def: ColumnDef; cards: BoardCardRow[] }
interface Lifted { id: string; col: number; index: number }

const focusTile = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card-open="${CSS.escape(id)}"]`)?.focus());

// Reordering by mouse and by keyboard: Space lifts a card, arrows choose a place, Space drops it, Escape cancels.
export function useDragOrder({ columns, label, onMove }: { columns: DragColumn[]; label: (c: BoardCardRow) => string; onMove: (card: BoardCardRow, status: CardStatus, beforeId?: string) => Promise<unknown> }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [lifted, setLiftedState] = useState<Lifted | null>(null);
  // Keys can arrive faster than a render, so the lifted card is also read from a ref.
  const held = useRef<Lifted | null>(null);
  const setLifted = (next: Lifted | null) => { held.current = next; setLiftedState(next); };
  const [message, setMessage] = useState('');

  const find = (id: string) => { for (const [col, c] of columns.entries()) { const index = c.cards.findIndex((x) => x.id === id); if (index >= 0) return { col, index, card: c.cards[index] }; } return null; };
  const others = (col: number, id: string) => columns[col].cards.filter((c) => c.id !== id);

  const place = async (card: BoardCardRow, col: number, beforeId: string | undefined) => {
    const problem = dropProblem(columns[col].def, card);
    if (problem) { setMessage(problem); return; }
    const status = statusFor(columns[col].def, card);
    setMessage(`${label(card)} moved to ${columns[col].def.title}.`);
    await onMove(card, status, beforeId);
    focusTile(card.id);
  };

  const dropOn = (e: DragEvent, col: number, beforeId?: string) => {
    e.preventDefault(); e.stopPropagation();
    const at = dragging ? find(dragging) : null;
    setDragging(null);
    if (at && at.card.id !== beforeId) void place(at.card, col, beforeId);
  };

  const keys = (card: BoardCardRow) => (e: KeyboardEvent) => {
    const at = find(card.id);
    if (!at) return;
    const lifted = held.current;
    if (!lifted || lifted.id !== card.id) {
      if (e.key === ' ') { e.preventDefault(); setLifted({ id: card.id, col: at.col, index: at.index }); setMessage(`${label(card)} lifted. Arrow keys choose a place, Space drops it, Escape cancels.`); }
      return;
    }
    const move = (col: number, index: number) => {
      const n = others(col, card.id).length;
      const next = { id: card.id, col, index: Math.max(0, Math.min(index, n)) };
      setLifted(next);
      setMessage(`${columns[col].def.title}, position ${next.index + 1} of ${n + 1}.`);
    };
    if (e.key === 'ArrowUp') { e.preventDefault(); move(lifted.col, lifted.index - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(lifted.col, lifted.index + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); move(Math.max(0, Math.min(columns.length - 1, lifted.col + (e.key === 'ArrowLeft' ? -1 : 1))), lifted.index); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLifted(null); setMessage('Move cancelled.'); }
    else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      const target = others(lifted.col, card.id)[lifted.index];
      setLifted(null);
      void place(card, lifted.col, target?.id);
    }
  };

  return {
    message, lifted: lifted?.id ?? null, dragging,
    tile: (card: BoardCardRow, col: number) => ({
      draggable: true,
      onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/plain', card.id); e.dataTransfer.effectAllowed = 'move'; setDragging(card.id); },
      onDragEnd: () => setDragging(null),
      onDragOver: (e: DragEvent) => { if (dragging) e.preventDefault(); },
      onDrop: (e: DragEvent) => dropOn(e, col, card.id),
    }),
    column: (col: number) => ({ onDragOver: (e: DragEvent) => { if (dragging) e.preventDefault(); }, onDrop: (e: DragEvent) => dropOn(e, col) }),
    keys,
  };
}
