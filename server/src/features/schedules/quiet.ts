import { createHash } from 'node:crypto';

export const quietPrompt = (prompt: string, marker: string): string =>
  `${prompt}\n\nIf nothing is new since the last time, begin your answer with the single line "${marker}" and add nothing else that matters.`;

const normal = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

export function resultHash(text: string): string {
  return createHash('sha256').update(normal(text)).digest('hex');
}

export function saysNothingNew(text: string, marker: string): boolean {
  return normal(text).startsWith(normal(marker));
}
