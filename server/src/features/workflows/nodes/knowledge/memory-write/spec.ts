import { z } from 'zod';
import { defineSpec, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'memory.write', category: 'data',
  config: z.strictObject({ text: words, kind: z.enum(['decision', 'lesson', 'preference', 'fact']), why: words.optional() }),
  ports: () => through, writes: () => [],
  help: { summary: 'Offers a memory. It waits in the Inbox until you accept it; nothing reaches a session before that.', example: 'Offer the lesson learned from the failed release as a "lesson".' },
});
