import type { KnowledgeGraphPart } from '../../../../../../contracts/api.ts';

export interface Rect { x: number; y: number; w: number; h: number }

const worst = (row: number[], side: number) => {
  const sum = row.reduce((a, b) => a + b, 0);
  return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
};

// Squarified treemap, as the Parts view draws it, so the shape starts from the same arrangement of parts.
export function squarify<T>(items: { item: T; weight: number }[], area: Rect): { item: T; rect: Rect }[] {
  const total = items.reduce((sum, i) => sum + Math.max(i.weight, 0), 0);
  if (!items.length || total <= 0) return [];
  const sizes = items.map((i) => (Math.max(i.weight, 0) * area.w * area.h) / total);
  const out: { item: T; rect: Rect }[] = [];
  let free = { ...area };
  let row: number[] = [];
  let start = 0;
  const place = () => {
    const sum = row.reduce((a, b) => a + b, 0);
    const across = free.w >= free.h;
    const thick = sum / (across ? free.h : free.w);
    let at = across ? free.y : free.x;
    for (let i = 0; i < row.length; i++) {
      const long = row[i] / thick;
      out.push({ item: items[start + i].item, rect: across ? { x: free.x, y: at, w: thick, h: long } : { x: at, y: free.y, w: long, h: thick } });
      at += long;
    }
    free = across ? { x: free.x + thick, y: free.y, w: free.w - thick, h: free.h } : { x: free.x, y: free.y + thick, w: free.w, h: free.h - thick };
    start += row.length;
    row = [];
  };
  for (let i = 0; i < sizes.length;) {
    const side = Math.min(free.w, free.h);
    if (!row.length || worst([...row, sizes[i]], side) <= worst(row, side)) { row.push(sizes[i]); i++; } else place();
  }
  if (row.length) place();
  return out;
}

// Parts sharing a first folder sit together, largest first, weighted below linear as the Parts view does.
export function partRects(parts: KnowledgeGraphPart[], area: Rect): Map<string, Rect> {
  const heads = new Map<string, KnowledgeGraphPart[]>();
  for (const p of parts) {
    const head = p.key.split('/')[0];
    heads.set(head, [...(heads.get(head) ?? []), p]);
  }
  const weight = (files: number) => Math.max(files, 1) ** 0.7;
  const groups = [...heads].map(([head, list]) => ({ head, list: list.sort((a, b) => b.files - a.files || a.key.localeCompare(b.key)), w: list.reduce((s, p) => s + weight(p.files), 0) }))
    .sort((a, b) => b.w - a.w || a.head.localeCompare(b.head));
  const out = new Map<string, Rect>();
  for (const { item: g, rect } of squarify(groups.map((g) => ({ item: g, weight: g.w })), area)) {
    for (const { item: p, rect: r } of squarify(g.list.map((p) => ({ item: p, weight: weight(p.files) })), rect)) out.set(p.key, r);
  }
  return out;
}
