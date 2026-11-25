import type { ProjectItem } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import { everyCard } from './read.ts';

// The cards as the saved items of before the board, which the project record mirrors for every screen that still reads them.
export async function itemsOf(db: Database, projectId: string): Promise<ProjectItem[]> {
  return (await everyCard(db, PERSONAL_SCOPE, projectId)).map((c) => ({
    id: c.id, text: c.title, done: c.status === 'done', createdAt: c.createdAt, status: c.status, number: c.number, sessionIds: c.sessionIds,
  }));
}
