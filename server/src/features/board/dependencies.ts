import type { CardKind } from '../../../../contracts/board.ts';
import { HttpError } from '../../shared/http.ts';

export interface CardRef { id: string; projectId: string; parentId: string | null; kind?: CardKind; parentKind?: CardKind | null }

// edges: card id to the ids it waits for. A new set of blockers for `card` must not lead back to it.
export function checkBlockers(card: CardRef, blockers: readonly CardRef[], wanted: readonly string[], edges: ReadonlyMap<string, readonly string[]>, max: number): void {
  if (wanted.length > max) throw new HttpError(`A card can wait for at most ${max} others.`);
  if (wanted.includes(card.id)) throw new HttpError('A card cannot wait for itself.');
  const found = new Map(blockers.map((b) => [b.id, b]));
  for (const id of wanted) {
    const b = found.get(id);
    if (!b || b.projectId !== card.projectId) throw new HttpError('A card can only wait for cards of the same project.');
  }
  const seen = new Set<string>();
  const reaches = (from: string): boolean => {
    if (from === card.id) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (edges.get(from) ?? []).some(reaches);
  };
  if (wanted.some(reaches)) throw new HttpError('That would make cards wait for each other in a circle.');
}

// An epic holds cards and is never held; below the epic a card has one level of sub-tasks.
export function checkParent(card: CardRef & { hasChildren: boolean }, parent: CardRef | undefined): void {
  if (!parent || parent.projectId !== card.projectId) throw new HttpError('The parent must be a card of the same project.');
  if (parent.id === card.id) throw new HttpError('A card cannot be its own parent.');
  if (card.kind === 'epic') throw new HttpError('An epic is the top level: it cannot go inside another card.');
  if (parent.kind === 'epic') return;
  if (parent.parentId && parent.parentKind !== 'epic') throw new HttpError('Sub-tasks go one level deep: that card is already a sub-task.');
  if (card.hasChildren) throw new HttpError('A card with sub-tasks cannot become a sub-task.');
}
