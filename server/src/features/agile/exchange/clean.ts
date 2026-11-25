import { stripHidden } from '../../../shared/scan.ts';

const BLOCKS = /<\s*(script|style|iframe|object|embed)\b[\s\S]{0,2000}?<\s*\/\s*\1\s*>/gi;
const TAGS = /<\/?[a-zA-Z!?][^>]{0,500}>/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export interface Cleaned { text: string; clipped: boolean }

// Imported text is data: markup, control and hidden characters go; the rest is kept as plain text and clipped.
export function cleanText(raw: string, max: number, multiline: boolean): Cleaned {
  let text = stripHidden(raw.slice(0, max * 2).normalize('NFC')).text.replace(/\r\n?/g, '\n').replace(BLOCKS, ' ').replace(TAGS, ' ').replace(CONTROL, '');
  text = multiline ? text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n') : text.replace(/\s+/g, ' ');
  text = text.trim();
  return text.length > max ? { text: text.slice(0, max).trimEnd(), clipped: true } : { text, clipped: raw.length > max * 2 };
}

const ID = /^[\p{L}\p{N}_.:#\/-]+$/u;
export const cleanId = (raw: string, max: number): string | null => { const v = raw.trim(); return v && v.length <= max && ID.test(v) ? v : null; };

export function cleanUrl(raw: string, max: number): string | null {
  const v = raw.trim();
  if (!v || v.length > max) return null;
  try {
    const u = new URL(v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}
