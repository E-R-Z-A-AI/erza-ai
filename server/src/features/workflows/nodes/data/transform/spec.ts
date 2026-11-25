import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

// No backtick, quote or space can reach a generated source: field names become quoted path steps.
const field = z.string().regex(/^[A-Za-z_][\w-]{0,63}(\.[A-Za-z_][\w-]{0,63}){0,3}$/, 'a field name: letters, digits, _ and -, up to four parts joined by dots');
const name = z.string().regex(/^[A-Za-z_]\w{0,63}$/, 'a name: letters, digits and _');
const scalar = z.union([z.string().max(1_000), z.number(), z.boolean(), z.null()]);
const last = (f: string) => f.split('.').at(-1)!;

export const jsonataSource = z.strictObject({ lang: z.literal('jsonata'), src: z.string().min(1) });

export const mode = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('filter'), where: z.array(z.strictObject({ field, op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'exists', 'missing']), value: scalar.optional() })).min(1).max(8), match: z.enum(['all', 'any']).default('all') }),
  z.strictObject({ mode: z.literal('sort'), by: z.array(z.strictObject({ field, order: z.enum(['asc', 'desc']).default('asc') })).min(1).max(4) }),
  z.strictObject({ mode: z.literal('limit'), count: z.int().min(0).max(100_000), from: z.enum(['start', 'end']).default('start') }),
  z.strictObject({ mode: z.literal('dedupe'), by: field.optional() }),
  z.strictObject({ mode: z.literal('group'), by: field, aggregates: z.array(z.strictObject({ field: field.optional(), fn: z.enum(['count', 'sum', 'average', 'min', 'max', 'first', 'last']), as: name })).min(1).max(12) }).refine((m) => m.aggregates.every((a) => a.fn === 'count' || a.field), { message: 'every aggregate but count names a field', path: ['aggregates'] }),
  z.strictObject({ mode: z.literal('split'), field }),
  z.strictObject({ mode: z.literal('merge'), other: ExpressionSchema, key: field, join: z.enum(['left', 'inner']).default('left') }),
  z.strictObject({ mode: z.literal('rename'), map: z.array(z.strictObject({ from: field, to: name })).min(1).max(20) }),
  z.strictObject({ mode: z.literal('pick'), fields: z.array(field).min(1).max(40) }).refine((m) => new Set(m.fields.map(last)).size === m.fields.length, { message: 'two picked fields end in the same name', path: ['fields'] }),
  z.strictObject({ mode: z.literal('jsonata'), source: jsonataSource }),
]);
export type TransformMode = z.infer<typeof mode>;
export interface TransformConfig { input: { lang: 'cel'; src: string }; output: string; transform: TransformMode }

export const spec = defineSpec({
  type: 'data.transform', category: 'data',
  config: z.strictObject({ input: ExpressionSchema, output: stateKey, transform: mode }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Filters, sorts, limits, de-duplicates, groups, splits, merges, renames or picks fields of a list, or runs your own JSONata on it, in a separate locked-down process.', example: 'state.big = state.orders where amount > 100, sorted by date.' },
});
