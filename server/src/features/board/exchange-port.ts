import type { BoardActor, BoardCard, BoardCardPatch, NewCard } from '../../../../contracts/board.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import { HttpError } from '../../shared/http.ts';
import { recordActivity } from './activity.ts';
import { cardSchemas } from './schema.ts';
import type { Board } from './service.ts';

const SETTLES = ['backlog', 'todo', 'blocked', 'in_review'] as const;

// What moving work in and out of the board needs: card writes inside the caller's transaction, nothing that starts or completes a card.
export interface WorkExchangePort {
  validate(card: unknown): NewCard;
  guard(projectId: string): Promise<void>;
  open(): Promise<Database>;
  list(projectId: string): Promise<BoardCard[]>;
  get(projectId: string, id: string): Promise<BoardCard | null>;
  insert(tx: Database, projectId: string, card: NewCard, by: BoardActor): Promise<BoardCard>;
  linkBlockers(tx: Database, projectId: string, id: string, wanted: string[]): Promise<string[]>;
  editFields(projectId: string, id: string, patch: Pick<BoardCardPatch, 'title' | 'description' | 'priority' | 'labels'>, by: BoardActor): Promise<boolean>;
  noteImport(tx: Database, cardId: string, by: BoardActor, status: string): Promise<void>;
  comments(cardId: string, after: string | null, limit: number): Promise<{ items: { at: string; text: string | null; kind: string }[]; next: string | null }>;
  announce(projectId: string, cardId: string, status: BoardCard['status']): Promise<void>;
  // Never into or out of In progress or Done; an epic has no review.
  settle(projectId: string, id: string, to: 'backlog' | 'todo' | 'blocked' | 'in_review', reason: string | null): Promise<BoardCard>;
  comment(projectId: string, id: string, text: string, by: BoardActor): Promise<void>;
}

export function workExchangePort(board: Board, cfg: BoardConfig & Pick<AgileConfig, 'agileDoneWhenChars'>): WorkExchangePort {
  const { cards } = board;
  return {
    validate: cardSchemas(cfg).newCard,
    guard: (projectId) => board.db.guard(projectId),
    open: () => board.db.open(),
    list: (projectId) => board.reader.cards(projectId),
    get: (projectId, id) => cards.get(PERSONAL_SCOPE, projectId, id),
    insert: (tx, projectId, card, by) => cards.insertIn(tx, PERSONAL_SCOPE, projectId, card, by),
    linkBlockers: (tx, projectId, id, wanted) => cards.linkBlockers(tx, PERSONAL_SCOPE, projectId, id, wanted),
    editFields: async (projectId, id, patch, by) => {
      const card = await cards.get(PERSONAL_SCOPE, projectId, id);
      if (!card) return false;
      await cards.update(PERSONAL_SCOPE, projectId, id, { version: card.version, ...patch }, by);
      return true;
    },
    noteImport: async (tx, cardId, by, status) => { await recordActivity(tx, cardId, by, 'field', null, { field: 'import', source: 'import', status }); },
    comments: (cardId, after, limit) => board.activity.page(cardId, after, limit),
    announce: (projectId, cardId, status) => board.announce(projectId, cardId, status),
    settle: async (projectId, id, to, reason) => {
      await board.idle();
      if (!(SETTLES as readonly string[]).includes(to)) throw new HttpError('A card is never moved to In progress or Done this way.', 403);
      const card = await cards.get(PERSONAL_SCOPE, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      if (card.status === 'done' || card.status === 'in_progress') throw new HttpError(`The card is ${card.status === 'done' ? "done, which is the person's own step" : 'in progress'}, so it is not moved this way.`, 409);
      if (to === 'in_review' && card.kind === 'epic') throw new HttpError('An epic is a goal, not work: it has no review. Close it when its cards are done.', 409);
      return cards.settle(PERSONAL_SCOPE, projectId, id, to, to === 'blocked' ? reason : null, card.status);
    },
    comment: async (projectId, id, text, by) => {
      const card = await cards.get(PERSONAL_SCOPE, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      await board.activity.add(card.id, by, 'comment', text);
    },
  };
}
