import { z } from 'zod';
import { fail, ok, type RuleOutcome } from './guard-rules.ts';

const unfence = (text: string) => text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');

export function parseAgainst(schema: object, text: string): { ok: true; value: unknown } | { ok: false; detail: string } {
  let parsed: unknown;
  try { parsed = JSON.parse(unfence(text)); } catch { return { ok: false, detail: 'The text is not JSON.' }; }
  const checked = z.fromJSONSchema(schema as never).safeParse(parsed);
  return checked.success ? { ok: true, value: parsed } : { ok: false, detail: `The JSON does not match the schema: ${checked.error.issues[0]?.message ?? 'invalid'}${checked.error.issues[0]?.path.length ? ` at ${checked.error.issues[0].path.join('.')}` : ''}.` };
}

export function schemaRule(schema: object, text: string): RuleOutcome {
  const r = parseAgainst(schema, text);
  return r.ok ? ok() : fail(r.detail);
}
