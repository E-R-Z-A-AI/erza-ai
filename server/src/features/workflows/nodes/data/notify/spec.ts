import { z } from 'zod';
import { defineSpec, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'notify', category: 'data', config: z.strictObject({ title: z.string().min(1).max(200).optional(), message: words }), ports: () => through, writes: () => [],
  help: { summary: 'Leaves you a note (plain text, with {{ }} values if you like, or an expression) in the ERZA Inbox, or sends it to your notification address when ACC_NOTIFY_URL is set.', example: 'Tell me when the nightly review is done.' },
});
