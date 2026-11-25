import { nodeInfo } from '../registry.ts';

type Schema = { type?: string | string[]; enum?: unknown[]; const?: unknown; properties?: Record<string, Schema>; required?: string[]; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[]; additionalProperties?: Schema | boolean };

function brief(s: Schema | undefined, depth: number): string {
  if (!s) return 'any';
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join('|');
  const union = s.anyOf ?? s.oneOf;
  if (union) return union.map((u) => brief(u, depth)).join(' | ');
  if (s.properties) {
    if (depth <= 0) return 'object';
    return `{ ${Object.entries(s.properties).map(([k, v]) => `${k}${s.required?.includes(k) ? '' : '?'}: ${brief(v, depth - 1)}`).join(', ')} }`;
  }
  if (s.type === 'array') return `${depth <= 0 ? '' : brief(s.items, depth - 1)}[]`;
  if (typeof s.additionalProperties === 'object') return `map of ${brief(s.additionalProperties, depth - 1)}`;
  return Array.isArray(s.type) ? s.type.join('|') : (s.type ?? 'any');
}

// One line per step type, built from the registry so the model is told exactly what the validator accepts.
export function nodeCatalogue(depth: number): string {
  return nodeInfo().map((n) => `- ${n.type} (${n.category}): ${n.help.summary}\n  in: ${n.ports.in.join(', ') || 'none'}; out: ${n.ports.out.join(', ') || 'none'}\n  config: ${brief(n.config as Schema, depth)}`).join('\n');
}
