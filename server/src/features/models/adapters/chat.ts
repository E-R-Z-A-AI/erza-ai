// Reasoning models may still emit their trace inline; a reply cut off by the token limit can leave it unclosed.
export const withoutThinking = (text: string): string => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
export const CUT_OFF = 'The model stopped at its token limit, so its reply is incomplete.';

// Strict structured output (Anthropic, OpenAI) refuses these keywords and open objects; the callers check the reply themselves.
const UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems']);
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) if (!UNSUPPORTED.has(k)) out[k] = strictSchema(v);
  if (out.type === 'object' && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}
