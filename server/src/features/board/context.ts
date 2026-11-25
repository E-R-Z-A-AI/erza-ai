import type { BoardActor, BoardCard } from '../../../../contracts/board.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { BoardDb } from './db.ts';

export interface CardContext {
  db: BoardDb;
  cfg: BoardConfig;
  // by and entered feed board triggers: only a person's create or column change starts a run.
  changed: (card: BoardCard, by?: BoardActor['kind'], entered?: boolean) => Promise<void>;
  removed: (projectId: string, cardId: string) => Promise<void>;
  active: (sessionId: string) => boolean;
}
