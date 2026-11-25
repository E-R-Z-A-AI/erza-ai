import { z } from 'zod';

const text = (max: number) => z.string().min(1).max(max);

export const TestCheckSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('equals'), key: text(120), value: z.unknown() }),
  z.strictObject({ kind: z.literal('contains'), key: text(120), value: z.unknown() }),
  z.strictObject({ kind: z.literal('cel'), src: text(2_000) }),
]);
export type TestCheck = z.infer<typeof TestCheckSchema>;

export const TestCaseSchema = z.strictObject({
  id: z.string().regex(/^[\w-]{1,64}$/, 'an id: letters, digits, _ or -'),
  name: text(120),
  input: z.record(z.string(), z.unknown()),
  decisions: z.array(text(2_000)).max(20).optional(),
  stubs: z.strictObject({
    http: z.array(z.strictObject({ match: text(500), method: z.string().max(10).optional(), status: z.int().min(100).max(599).optional(), body: z.unknown().optional() })).max(20).optional(),
    model: z.record(z.string(), z.string().max(20_000)).optional(),
  }).optional(),
  live: z.boolean().optional(),
  expect: z.strictObject({ status: z.enum(['finished', 'failed', 'waiting']).optional(), checks: z.array(TestCheckSchema).max(20) }),
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const testCasesSchema = (max: number) => z.array(TestCaseSchema).max(max).refine((c) => new Set(c.map((x) => x.id)).size === c.length, 'each case id once');

export interface TestResult { id: string; name: string; outcome: 'passed' | 'failed' | 'skipped'; reason?: string; ms: number }
export interface WorkflowTestsResponse { cases: TestCase[]; max: number }
export interface WorkflowTestRunResponse { results: TestResult[]; passed: number; failed: number; skipped: number }
