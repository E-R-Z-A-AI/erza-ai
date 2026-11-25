export interface Rect { x: number; y: number; w: number; h: number }
export interface Placed<T> { item: T; rect: Rect }

const worst = (row: number[], side: number) => {
  const sum = row.reduce((a, b) => a + b, 0);
  return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
};

// Squarified treemap (Bruls, Huizing, van Wijk): cells as close to square as the order allows. Items are laid out in
// the order given, so the caller's stable sort makes the same input give the same picture.
export function squarify<T>(items: { item: T; weight: number }[], area: Rect, gap = 0): Placed<T>[] {
  const total = items.reduce((sum, i) => sum + Math.max(i.weight, 0), 0);
  if (!items.length || total <= 0 || area.w <= 0 || area.h <= 0) return [];
  const scale = (area.w * area.h) / total;
  const sizes = items.map((i) => Math.max(i.weight, 0) * scale);
  const out: Placed<T>[] = [];
  let free = { ...area };
  let row: number[] = [];
  let start = 0;
  const place = () => {
    const sum = row.reduce((a, b) => a + b, 0);
    if (free.w >= free.h) {
      const w = sum / free.h;
      let y = free.y;
      row.forEach((s, i) => { out.push({ item: items[start + i].item, rect: { x: free.x, y, w, h: s / w } }); y += s / w; });
      free = { x: free.x + w, y: free.y, w: free.w - w, h: free.h };
    } else {
      const h = sum / free.w;
      let x = free.x;
      row.forEach((s, i) => { out.push({ item: items[start + i].item, rect: { x, y: free.y, w: s / h, h } }); x += s / h; });
      free = { x: free.x, y: free.y + h, w: free.w, h: free.h - h };
    }
    start += row.length;
    row = [];
  };
  for (let i = 0; i < sizes.length;) {
    const side = Math.min(free.w, free.h);
    if (!row.length || worst([...row, sizes[i]], side) <= worst(row, side)) { row.push(sizes[i]); i++; } else place();
  }
  if (row.length) place();
  const g = gap / 2;
  return out.map(({ item, rect }) => ({ item, rect: { x: rect.x + g, y: rect.y + g, w: Math.max(rect.w - gap, 0), h: Math.max(rect.h - gap, 0) } }));
}

export interface Frame { name: string; rect: Rect }

// Groups first, then each group's items inside it under a heading strip; a group of one is drawn as its item alone.
export function nested<T>(groups: { name: string; items: { item: T; weight: number }[] }[], area: Rect, gap: number, header: number): { cells: Placed<T>[]; frames: Frame[] } {
  const outer = squarify(groups.map((g) => ({ item: g, weight: g.items.reduce((s, i) => s + i.weight, 0) })), area, gap);
  const cells: Placed<T>[] = [];
  const frames: Frame[] = [];
  for (const { item: g, rect } of outer) {
    if (g.items.length === 1) { cells.push({ item: g.items[0].item, rect }); continue; }
    frames.push({ name: g.name, rect });
    cells.push(...squarify(g.items, { x: rect.x + gap / 2, y: rect.y + header, w: rect.w - gap, h: rect.h - header - gap / 2 }, gap));
  }
  return { cells, frames };
}
