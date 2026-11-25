import type { Measure } from './labels.ts';

const widths = new Map<string, number>();
const CACHE_LIMIT = 20_000;
let context: CanvasRenderingContext2D | null = null;

// Text widths for fitting labels, measured once per font and string on an offscreen canvas.
export function measurer(font: string): Measure {
  return (text) => {
    const key = `${font}\0${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    context ??= document.createElement('canvas').getContext('2d');
    if (!context) return text.length * 7;
    context.font = font;
    const width = context.measureText(text).width;
    if (widths.size > CACHE_LIMIT) widths.clear();
    widths.set(key, width);
    return width;
  };
}

export const monoFont = (weight: number, px: number) =>
  `${weight} ${px}px ${getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace'}`;

export const sansFont = (weight: number, px: number) => `${weight} ${px}px ${getComputedStyle(document.body).fontFamily}`;
