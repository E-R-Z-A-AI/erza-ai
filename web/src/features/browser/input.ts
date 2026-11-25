import type { BrowserInputEvent } from '../../../../contracts/browser.ts';

export interface Box { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }

// From a point on the drawn frame to CSS pixels of the page, kept inside the page.
export function toPage(clientX: number, clientY: number, box: Box, page: Size): { x: number; y: number } {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const x = box.width ? ((clientX - box.left) / box.width) * page.width : 0;
  const y = box.height ? ((clientY - box.top) / box.height) * page.height : 0;
  return { x: Math.round(clamp(x, page.width)), y: Math.round(clamp(y, page.height)) };
}

export const modsOf = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number =>
  (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);

// A printable key reaches the page as typed text (so Arabic and IME work); everything else goes as a key press.
// Ctrl with Alt is AltGr on Windows layouts, which types a character.
export const isTextKey = (e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean =>
  [...e.key].length === 1 && !e.metaKey && (!e.ctrlKey || e.altKey);

// Keys mid-composition that name no key the page could be sent; the composed text follows as text.
export const isOpaqueKey = (key: string): boolean => key === 'Dead' || key === 'Process' || key === 'Unidentified';

// Shift+Escape hands the keyboard back to ERZA; a plain Escape still reaches the page.
export const isReleaseKey = (e: { key: string; shiftKey: boolean }): boolean => e.key === 'Escape' && e.shiftKey;

export const BUTTONS = ['left', 'middle', 'right'] as const;
export const buttonOf = (b: number): (typeof BUTTONS)[number] => BUTTONS[b] ?? 'left';

// Moves between flushes collapse to the last one; a flush splits into requests of at most `max` events.
export class InputQueue {
  private events: BrowserInputEvent[] = [];
  private readonly max: number;
  constructor(max: number) { this.max = Math.max(1, Math.floor(max)); }

  push(e: BrowserInputEvent): void {
    const last = this.events.at(-1);
    if (e.t === 'move' && last?.t === 'move') this.events[this.events.length - 1] = e;
    else this.events.push(e);
  }

  get size(): number { return this.events.length; }

  take(): BrowserInputEvent[][] {
    const out: BrowserInputEvent[][] = [];
    for (let i = 0; i < this.events.length; i += this.max) out.push(this.events.slice(i, i + this.max));
    this.events = [];
    return out;
  }
}
