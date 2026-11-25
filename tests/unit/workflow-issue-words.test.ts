import { expect, test } from 'vitest';
import { z } from 'zod';
import { plainIssue } from '../../server/src/features/workflows/issue-words.ts';

const words = (schema: z.ZodType, value: unknown) => plainIssue(schema.safeParse(value).error!.issues[0]);

test('schema failures read as plain sentences, with no schema wording', () => {
  expect(words(z.string().min(1), '')).toBe('needs a value.');
  expect(words(z.url(), 'x')).toBe('is not a web address ERZA can read.');
  expect(words(z.union([z.string(), z.number()]), true)).toBe('is not valid.');
  expect(words(z.enum(['a', 'b']), 'c')).toBe('must be one of: a, b.');
  expect(words(z.number().max(5), 9)).toBe('allows at most 5.');
  expect(words(z.string(), { a: 1 })).toBe('should be text, not an object.');
});

test('a persona in the permission list shows its name, and a removed one is not shown as an id', async () => {
  const { manifestLines, actorWords } = await import('../../web/src/features/workflows/publish/manifestWords.ts');
  const nameOf = (id: string) => (id === 'persona:p1' ? 'Reviewer' : null);
  expect(manifestLines({ profiles: ['persona:p1', 'persona:gone'] }, nameOf)).toEqual(['Asks these models or personas: Reviewer, a persona that was removed.']);
  expect(actorWords('person:owner')).toBe('you');
});

test('every setting of the map step has a written label and no jargon in its help', async () => {
  const { labelFor, helpFor } = await import('../../web/src/features/workflows/details/dynamic/wording.ts');
  const { spec } = await import('../../server/src/features/workflows/nodes/flow/map/spec.ts');
  const keys = Object.keys((spec.config as unknown as { shape: object }).shape);
  const raw = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
  for (const k of keys) expect(labelFor('flow.map', k), k).not.toBe(raw(k));
  for (const text of [spec.help.summary, ...keys.map((k) => helpFor(k, 'flow.map') ?? '')]) expect(text).not.toMatch(/itemsKey|collect-errors|fail-fast|expression/);
});
