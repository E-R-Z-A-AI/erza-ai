import { parseDocument } from 'yaml';

const BAD = new Set(['__proto__', 'constructor', 'prototype']);

function clean(v: unknown, depth = 0): unknown {
  if (depth > 200) throw new Error('The description is nested too deeply.');
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !BAD.has(k)).map(([k, x]) => [k, clean(x, depth + 1)]));
  return v;
}

// JSON when it starts like JSON, otherwise YAML read with the plain core schema: no custom tags, no merge keys, duplicate keys refused, few aliases (an alias bomb fails instead of expanding). The caller checks the size first.
export function parseSpecText(text: string, maxAliases: number): unknown {
  if (/^\s*[{[]/.test(text)) return clean(JSON.parse(text));
  const doc = parseDocument(text, { schema: 'core', version: '1.2', uniqueKeys: true, merge: false, strict: true });
  if (doc.errors.length) throw new Error(doc.errors[0]!.message);
  if (doc.warnings.length) throw new Error(doc.warnings[0]!.message);
  return clean(doc.toJS({ maxAliasCount: maxAliases }));
}
