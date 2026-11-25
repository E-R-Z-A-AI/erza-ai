import { redactSecrets } from '../../../shared/redact.ts';
import type { ExternalNode, ExternalWorkflow } from './schema.ts';

// Put where a literal secret was; the secret itself never reaches the draft, the report or a log.
export const DROPPED = '••• hidden •••';

export interface Dropped { node: string; at: string }

const literal = (text: string, key?: string): string | null => {
  const whole = redactSecrets(text);
  if (whole.redacted) return whole.text;
  if (/^(bearer|basic|token)\s/i.test(text) && redactSecrets(`authorization: ${text}`).redacted) return DROPPED;
  // A value under a name such as apiKey or password is the secret itself; an expression is not a literal.
  if (key && !text.startsWith('=') && redactSecrets(`${key}=${text}`).redacted) return DROPPED;
  return null;
};

function clean(v: unknown, at: string, found: string[], key?: string): unknown {
  if (typeof v === 'string') { const out = literal(v, key); if (out === null) return v; found.push(at); return out; }
  if (Array.isArray(v)) return v.map((x, i) => clean(x, `${at}[${i}]`, found));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    // A { name, value } pair, as headers and query parameters are written, names its value.
    const pair = typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }).name : undefined;
    for (const [k, x] of Object.entries(v)) Object.defineProperty(out, k, { value: clean(x, `${at}.${k}`, found, k === 'value' && pair ? pair : k), enumerable: true, writable: true, configurable: true });
    return out;
  }
  return v;
}

// Every literal secret in the file is dropped before anything else reads it; the person is told where, never what.
export function dropSecrets(source: ExternalWorkflow): { source: ExternalWorkflow; dropped: Dropped[] } {
  const dropped: Dropped[] = [];
  const renamed = new Map<string, string>();
  const nodes = source.nodes.map((n, i): ExternalNode => {
    const name = literal(n.name) === null ? n.name : `Step ${i + 1}`;
    if (name !== n.name) { renamed.set(n.name, name); dropped.push({ node: name, at: 'name' }); }
    const found: string[] = [];
    const parameters = clean(n.parameters, 'parameters', found) as Record<string, unknown>;
    dropped.push(...found.map((at) => ({ node: name, at })));
    return { ...n, name, parameters };
  });
  const title = source.name !== undefined && literal(source.name) !== null ? undefined : source.name;
  if (title !== source.name) dropped.push({ node: 'the workflow', at: 'name' });
  if (!renamed.size) return { source: { ...source, name: title, nodes }, dropped };
  const rename = (s: string) => renamed.get(s) ?? s;
  const connections: ExternalWorkflow['connections'] = {};
  for (const [from, byType] of Object.entries(source.connections)) {
    const out: ExternalWorkflow['connections'][string] = {};
    for (const [type, outputs] of Object.entries(byType)) out[type] = outputs.map((links) => links?.map((l) => ({ ...l, node: rename(l.node) })) ?? null);
    Object.defineProperty(connections, rename(from), { value: out, enumerable: true, writable: true, configurable: true });
  }
  return { source: { ...source, name: title, nodes, connections }, dropped };
}
