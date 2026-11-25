// Shipped in the exported runner, so the answer check needs no package.
// shortcut: checks type, required, properties and enum only; a full JSON Schema check would need a validator the runner can carry.
type Schema = { type?: unknown; properties?: Record<string, Schema>; required?: unknown; enum?: unknown[]; items?: Schema };

const typeOk = (t: unknown, v: unknown): boolean => {
  if (t === undefined) return true;
  if (Array.isArray(t)) return t.some((x) => typeOk(x, v));
  if (t === 'integer') return Number.isInteger(v);
  if (t === 'number') return typeof v === 'number' && Number.isFinite(v);
  if (t === 'array') return Array.isArray(v);
  if (t === 'object') return !!v && typeof v === 'object' && !Array.isArray(v);
  if (t === 'null') return v === null;
  return typeof v === t;
};

export function schemaMiss(schema: Schema, value: unknown, at = ''): string | null {
  const where = at ? ` at ${at}` : '';
  if (!typeOk(schema.type, value)) return `expected ${JSON.stringify(schema.type)}${where}`;
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) return `not one of the allowed values${where}`;
  if (Array.isArray(value) && schema.items) for (const [i, v] of value.entries()) { const miss = schemaMiss(schema.items, v, `${at}${at ? '.' : ''}${i}`); if (miss) return miss; }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    for (const key of Array.isArray(schema.required) ? schema.required : []) if (!(key in o)) return `missing "${String(key)}"${where}`;
    for (const [key, sub] of Object.entries(schema.properties ?? {})) if (key in o) { const miss = schemaMiss(sub, o[key], `${at}${at ? '.' : ''}${key}`); if (miss) return miss; }
  }
  return null;
}

const unfence = (text: string) => text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
const inner = (text: string) => { const from = text.indexOf('{'); const to = text.lastIndexOf('}'); return from >= 0 && to > from ? text.slice(from, to + 1) : text; };

export function readStructured(schema: object, text: string): { ok: true; value: unknown } | { ok: false; detail: string } {
  let detail = 'The answer is not JSON.';
  for (const candidate of [unfence(text), inner(text)]) {
    let value: unknown;
    try { value = JSON.parse(candidate); } catch { continue; }
    const miss = schemaMiss(schema as Schema, value);
    if (!miss) return { ok: true, value };
    detail = `The JSON does not match the schema: ${miss}.`;
  }
  return { ok: false, detail };
}

export const withSchema = (prompt: string, schema: object): string => `${prompt}\n\nAnswer with only a JSON object that matches this JSON Schema, no other text:\n${JSON.stringify(schema)}`;

// One repair try with the reason, then the step fails with the detail.
export async function answerStructured(p: { schema: object; prompt: string; repairPrompt: string; ask: (prompt: string) => Promise<{ text: string; costUsd: number | null }> }): Promise<{ text: string; value: unknown; costUsd: number | null }> {
  const first = await p.ask(withSchema(p.prompt, p.schema));
  const read = readStructured(p.schema, first.text);
  if (read.ok) return { text: first.text, value: read.value, costUsd: first.costUsd };
  const again = await p.ask(`${withSchema(p.prompt, p.schema)}\n\nYour last answer was:\n${first.text}\n\n${p.repairPrompt.replace('{reason}', read.detail)}`);
  const second = readStructured(p.schema, again.text);
  const costUsd = first.costUsd === null || again.costUsd === null ? null : first.costUsd + again.costUsd;
  if (!second.ok) throw new Error(`The model's answer did not match the answer format, even after one more try. ${second.detail}`);
  return { text: again.text, value: second.value, costUsd };
}
