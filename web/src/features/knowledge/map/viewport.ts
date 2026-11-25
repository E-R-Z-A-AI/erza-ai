export interface View { k: number; x: number; y: number }
export interface Size { w: number; h: number }
export interface Point { x: number; y: number }

export const IDENTITY: View = { k: 1, x: 0, y: 0 };

// Never smaller than the fitted picture, and never panned past its edges.
export function clampView(v: View, size: Size, max: number): View {
  const k = Math.min(max, Math.max(1, v.k));
  return { k, x: Math.min(0, Math.max(size.w - size.w * k, v.x)), y: Math.min(0, Math.max(size.h - size.h * k, v.y)) };
}

export function zoomAt(v: View, factor: number, at: Point, size: Size, max: number): View {
  const k = Math.min(max, Math.max(1, v.k * factor));
  return clampView({ k, x: at.x - ((at.x - v.x) * k) / v.k, y: at.y - ((at.y - v.y) * k) / v.k }, size, max);
}
