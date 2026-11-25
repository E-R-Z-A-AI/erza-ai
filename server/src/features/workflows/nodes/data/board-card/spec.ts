import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, through, words } from '../../shared.ts';

const Config = z.strictObject({ card: z.union([z.string(), ExpressionSchema]).optional(), status: z.enum(['backlog', 'todo', 'blocked', 'in_review']).optional(), reason: words.optional(), comment: words.optional() });

// An older config: doing is dropped, done becomes In review, the title a comment.
export function migrate(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const { status, title, ...rest } = raw as Record<string, unknown>;
  if (status !== 'done' && status !== 'doing' && title === undefined) return raw;
  const moved = status === 'done' ? { status: 'in_review' } : status === 'doing' || status === undefined ? {} : { status };
  return { ...rest, ...moved, ...(title === undefined ? {} : typeof title === 'string' ? { comment: title } : { title }) };
}

export const spec = defineSpec({
  type: 'board.card', category: 'project', config: Config, migrate, ports: () => through, writes: () => [],
  help: { summary: 'Moves a card of the run\'s project to Backlog, To do, Blocked or In review and can add a comment; never to In progress or Done.', example: 'Move the card to In review when the review passes.' },
});
