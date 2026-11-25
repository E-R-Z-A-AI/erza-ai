import type { ServiceAction } from '../definition.ts';
import { dig } from '../mapping.ts';

type Page = { status: number; ok: boolean; body: unknown; headers?: Record<string, string> };
type Paginate = NonNullable<ServiceAction['paginate']>;

// itemsPath "." is the answer itself, for services that return a bare list.
function place(body: unknown, path: string, items: unknown[]): unknown {
  const keys = path.split('.').filter(Boolean);
  if (!keys.length) return items;
  const root: Record<string, unknown> = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>) } : {};
  let at = root;
  for (const k of keys.slice(0, -1)) { const next = at[k] && typeof at[k] === 'object' ? { ...(at[k] as Record<string, unknown>) } : {}; at[k] = next; at = next; }
  at[keys[keys.length - 1]!] = items;
  return root;
}

// Reads pages until a short or empty page, no next cursor, or a cap; a failed page ends the walk and is returned as the answer.
export async function readPages(p: Paginate, input: Record<string, unknown>, caps: { pages: number; items: number }, fetchPage: (query: Record<string, unknown>) => Promise<Page>): Promise<Page & { truncated: boolean }> {
  const items: unknown[] = [];
  let first: Page | null = null;
  let at: unknown = input[p.param] ?? (p.mode === 'page' ? 1 : p.mode === 'offset' ? 0 : undefined);
  const size = p.size ? Number(input[p.size.param] ?? p.size.value) : undefined;
  let truncated = false;
  for (let n = 0; ; n++) {
    if (n === caps.pages) { truncated = true; break; }
    const query = { ...(at === undefined ? {} : { [p.param]: at }), ...(p.size ? { [p.size.param]: size } : {}) };
    const page = await fetchPage(query);
    if (!page.ok) return { ...page, truncated };
    first ??= page;
    const found = dig(page.body, p.itemsPath);
    const got = Array.isArray(found) ? found : [];
    items.push(...got);
    if (items.length >= caps.items) { truncated = true; items.length = caps.items; break; }
    if (!got.length || (p.mode !== 'cursor' && size !== undefined && got.length < size)) break;
    if (p.mode === 'cursor') { at = p.nextPath ? dig(page.body, p.nextPath) : undefined; if (at === undefined || at === null || at === '') break; }
    else at = Number(at) + (p.mode === 'page' ? 1 : got.length);
  }
  return { ...(first ?? { status: 200, ok: true, body: null }), body: place(first?.body, p.itemsPath, items), truncated };
}
