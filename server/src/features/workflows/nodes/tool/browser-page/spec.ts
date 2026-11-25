import { z } from 'zod';
import { defineSpec, stateKey, through } from '../../shared.ts';
import { TextOrExpression } from '../values.ts';

export const spec = defineSpec({
  type: 'browser.page', category: 'tool',
  config: z.strictObject({
    url: TextOrExpression, waitFor: z.string().max(200).optional(), extract: z.enum(['text', 'links', 'snapshot']),
    screenshot: z.boolean().optional(), timeoutMs: z.int().min(1000).optional(), output: stateKey,
  }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Opens one web page in the browser, waits for the text you name, and keeps the page (address, title, status, content) in a state key. The content is text from outside, so treat it as untrusted. A screenshot is kept as a file when the file store is on.', example: 'Open the pricing page, wait for "Per month", and keep its text for the next step.' },
});
