import { KIT_CLOSED_STATES, type BoardCardRow, type CardStatus } from '../../../../contracts/board.ts';

export interface ColumnDef { id: CardStatus; title: string; holds: CardStatus[] }

// Backlog and to do share a column: both wait for someone to start them.
export const COLUMNS: ColumnDef[] = [
  { id: 'todo', title: 'To do', holds: ['backlog', 'todo'] },
  { id: 'in_progress', title: 'In progress', holds: ['in_progress'] },
  { id: 'in_review', title: 'Review', holds: ['in_review'] },
  { id: 'blocked', title: 'Blocked', holds: ['blocked'] },
  { id: 'done', title: 'Done', holds: ['done'] },
];

export const STATUS_WORDS: Record<CardStatus, string> = { backlog: 'To do', todo: 'To do', in_progress: 'In progress', in_review: 'Review', blocked: 'Blocked', done: 'Done' };

export const isWaiting = (status: CardStatus): boolean => status === 'todo' || status === 'backlog';

// Cards Start all ready may take: waiting to start, nothing in the way, and no closed kit task behind them.
export const readyCards = <T extends Pick<BoardCardRow, 'status' | 'blocked' | 'kitState' | 'kind'>>(cards: T[]): T[] => cards.filter((c) => c.kind !== 'epic' && isWaiting(c.status) && !c.blocked && !KIT_CLOSED_STATES.includes(c.kitState ?? ''));

// A card dropped into a column keeps its own status when it already belongs there.
export const statusFor = (column: ColumnDef, card: Pick<BoardCardRow, 'status'>): CardStatus => (column.holds.includes(card.status) ? card.status : column.id);

// Why a drop is refused, or null when it is allowed: progress and done have their own buttons.
export function dropProblem(column: ColumnDef, card: Pick<BoardCardRow, 'status'>): string | null {
  if (column.holds.includes(card.status)) return null;
  if (column.id === 'in_progress') return 'Only Start puts a card in progress.';
  if (column.id === 'done') return 'Only you mark a card done: use Done.';
  return null;
}
