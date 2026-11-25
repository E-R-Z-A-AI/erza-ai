import { preview, type RunData } from './valuePicker.ts';

const SLOT = /\{\{\s*([^{}]*?)\s*\}\}/g;

// A bare {{word}} is left alone by the server, so only a slot with more than a word is a template.
export const isTemplate = (text: string): boolean => [...text.matchAll(SLOT)].some((m) => !/^\w+$/.test(m[1]));

export const slot = (ref: string): string => `{{ ${ref} }}`;

// The text as a run would write it, where every slot can be read from the run on screen; null when one cannot.
export function render(text: string, run: RunData | null): string | null {
  let missing = false;
  const out = text.replace(SLOT, (all, src: string) => {
    if (/^\w+$/.test(src)) return all;
    const p = preview(src, run);
    if (p.kind === 'none') { missing = true; return all; }
    return typeof p.value === 'string' ? p.value : JSON.stringify(p.value);
  });
  return missing ? null : out;
}
