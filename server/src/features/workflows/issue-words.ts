import type { z } from 'zod';

const KIND: Record<string, string> = { string: 'text', number: 'a number', boolean: 'true or false', object: 'an object', array: 'a list', int: 'a whole number' };
const kind = (k: unknown) => KIND[String(k)] ?? String(k);
const noun = (origin: unknown, n: number) => (origin === 'string' ? `${n} character${n === 1 ? '' : 's'}` : origin === 'array' || origin === 'set' ? `${n} item${n === 1 ? '' : 's'}` : String(n));

export function plainIssue(i: z.core.$ZodIssue): string {
  const x = i as unknown as { expected?: unknown;  origin?: unknown; minimum?: number; maximum?: number; format?: string; inclusive?: boolean; values?: unknown[] };
  switch (i.code) {
    case 'invalid_type': return `should be ${kind(x.expected)}, not ${kind(/received (\w+)/.exec(i.message)?.[1] ?? 'something else')}.`;
    case 'too_small': return x.origin === 'string' && x.minimum === 1 ? 'needs a value.' : `needs at least ${noun(x.origin, Number(x.minimum))}.`;
    case 'too_big': return `allows at most ${noun(x.origin, Number(x.maximum))}.`;
    case 'invalid_format': return x.format === 'url' ? 'is not a web address ERZA can read.' : x.format === 'email' ? 'is not an email address.' : 'is not in the expected form.';
    case 'invalid_value': return x.values?.length ? `must be one of: ${x.values.map(String).join(', ')}.` : 'is not an allowed value.';
    default: return 'is not valid.';
  }
}
