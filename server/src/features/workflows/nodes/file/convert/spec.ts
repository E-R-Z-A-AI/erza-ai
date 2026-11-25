import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

const PAIRS = ['csv>json', 'json>csv', 'json>md', 'html>md', 'md>txt', 'xlsx>csv'] as const;

export const spec = defineSpec({
  type: 'file.convert', category: 'data',
  config: z.strictObject({ pair: z.enum(PAIRS), source: ExpressionSchema, as: z.enum(['value', 'file']).default('value'), name: z.string().min(1).max(255).optional(), sheet: z.string().min(1).max(100).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Converts a file or a value: CSV to JSON, JSON to CSV or a Markdown table, HTML to Markdown, Markdown to text, a sheet to CSV.', example: 'state.rows = the uploaded CSV as a list of objects.' },
});
