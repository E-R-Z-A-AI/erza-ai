import type { CanvasNote } from '../../../../../contracts/workflows.ts';

export const NOTE_COLORS = [
  { id: 'yellow', label: 'Yellow', tint: 'var(--cat-human)' },
  { id: 'blue', label: 'Blue', tint: 'var(--cat-flow)' },
  { id: 'green', label: 'Green', tint: 'var(--cat-start)' },
  { id: 'purple', label: 'Purple', tint: 'var(--cat-data)' },
  { id: 'grey', label: 'Grey', tint: 'var(--cat-time)' },
] as const;

export const NOTE_PREFIX = 'note:';
export const isNoteId = (id: string): boolean => id.startsWith(NOTE_PREFIX);
export const tintOf = (color: string): string => (NOTE_COLORS.find((c) => c.id === color) ?? NOTE_COLORS[0]).tint;

export function addNote(notes: CanvasNote[], at: { x: number; y: number }, size: { w: number; h: number }): CanvasNote[] {
  let n = notes.length + 1;
  while (notes.some((x) => x.id === `n${n}`)) n++;
  return [...notes, { id: `n${n}`, x: at.x, y: at.y, w: size.w, h: size.h, text: '', color: NOTE_COLORS[0].id }];
}

export const patchNote = (notes: CanvasNote[], id: string, patch: Partial<Omit<CanvasNote, 'id'>>): CanvasNote[] => notes.map((n) => (n.id === id ? { ...n, ...patch } : n));

export const dropNotes = (notes: CanvasNote[], ids: string[]): CanvasNote[] => notes.filter((n) => !ids.includes(n.id));
