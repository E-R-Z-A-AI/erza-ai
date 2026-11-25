import type { NodeContext } from './steps.ts';

const TITLE_KEYS = ['title', 'name', 'label', 'task', 'subject', 'id'];

// The state keys the running for-each loops put their current item in, the innermost last.
export const itemKeys = (ctx: NodeContext): string[] => Object.keys(ctx.vars.each ?? {}).map((id) => (ctx.graph.node(id).config as { item: string }).item);

export function itemLabel(ctx: NodeContext, chars: number): string | null {
  const key = itemKeys(ctx).at(-1);
  const item = key ? ctx.vars.values[key] : null;
  if (item === null || item === undefined) return null;
  const rec = typeof item === 'object' ? item as Record<string, unknown> : null;
  const named = rec ? TITLE_KEYS.map((k) => rec[k]).find((v) => typeof v === 'string' && v.trim()) as string | undefined : undefined;
  const flat = (named ?? (typeof item === 'string' ? item : JSON.stringify(item))).replace(/\s+/g, ' ').trim();
  return flat.length > chars ? `${flat.slice(0, chars)}...` : flat;
}
