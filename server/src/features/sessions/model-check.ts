import type { CatalogEntry } from '../../../../contracts/api.ts';

// A shorter id than this is too vague to count as a match by containment.
const MIN_CONTAINED = 3;
const norm = (id: string) => id.trim().toLowerCase();

// A runtime may report a dated or prefixed form of the id asked for, so containment counts as the same model.
export function sameModel(requested: string, observed: string): boolean {
  const a = norm(requested);
  const b = norm(observed);
  return a === b || (Math.min(a.length, b.length) >= MIN_CONTAINED && (a.includes(b) || b.includes(a)));
}

const rate = (e: CatalogEntry | undefined) => (e?.price && e.price.inPerM !== null && e.price.outPerM !== null ? e.price.inPerM + e.price.outPerM : null);
export const priceOf = (entries: CatalogEntry[], id: string) => find(entries, id)?.price ?? null;
const find = (entries: CatalogEntry[], id: string) => entries.find((e) => norm(e.id) === norm(id)) ?? entries.find((e) => sameModel(e.id, id));

// Unknown prices are never "dearer": a known rise is what triggers the budget re-check.
export function dearer(entries: CatalogEntry[], requested: string, observed: string): boolean {
  const was = rate(find(entries, requested));
  const now = rate(find(entries, observed));
  return was !== null && now !== null && now > was;
}
