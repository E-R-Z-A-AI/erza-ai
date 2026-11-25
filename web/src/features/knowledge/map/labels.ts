export type Measure = (text: string) => number;

const ELLIPSIS = '…';

// The start and the end stay, the middle gives way: "server/src/…/knowledge", "very-long-na…ame.md".
export function middle(text: string, max: number, measure: Measure): string {
  if (measure(text) <= max) return text;
  let lo = 0;
  let hi = text.length - 1;
  let best = '';
  while (lo <= hi) {
    const keep = (lo + hi) >> 1;
    const head = Math.floor(keep * 0.4);
    const candidate = keep ? `${text.slice(0, head)}${ELLIPSIS}${text.slice(text.length - (keep - head))}` : '';
    if (keep && measure(candidate) <= max) { best = candidate; lo = keep + 1; } else hi = keep - 1;
  }
  return best;
}

// A path's folder part gives way before its name; the name is cut only once the folder part is gone.
export function fitPath(prefix: string, name: string, max: number, measure: Measure): { prefix: string; name: string } {
  if (measure(prefix + name) <= max) return { prefix, name };
  const room = max - measure(name);
  const cut = prefix && room > measure(`x${ELLIPSIS}/`) ? middle(prefix, room, measure) : '';
  return cut.length > 3 ? { prefix: cut, name } : { prefix: '', name: middle(name, max, measure) };
}

export interface LabelSpace { w: number; h: number }
export interface LabelRule { minWidth: number; line: number; pad: number }
export type LabelShow = 'none' | 'name' | 'name+detail';

// What a cell can hold: a name once it is wide and tall enough, then a line of detail under it.
export function labelShow(space: LabelSpace, rule: LabelRule): LabelShow {
  const w = space.w - rule.pad * 2;
  const h = space.h - rule.pad * 2;
  if (w < rule.minWidth || h < rule.line) return 'none';
  return h < rule.line * 2 ? 'name' : 'name+detail';
}

// A cell too small to hold its own label gets one floating over the picture while it is pointed at, picked or found.
export const needsCallout = (show: LabelShow, forced: boolean) => forced && show === 'none';
