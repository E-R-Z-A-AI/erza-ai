import type { ChannelLang } from '../../shared/config/approval-channels.ts';
import ar from './strings.ar.json' with { type: 'json' };
import en from './strings.en.json' with { type: 'json' };

export type LineKey = keyof typeof en;
export type Lines = (key: LineKey, vars?: Record<string, string | number>) => string;

const TABLES: Record<ChannelLang, Record<LineKey, string>> = { en, ar };

// Fixed lines only: names and questions the person wrote are passed in as they are.
export function linesFor(lang: ChannelLang): Lines {
  const table = TABLES[lang];
  return (key, vars = {}) => table[key].replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export const english = linesFor('en');
