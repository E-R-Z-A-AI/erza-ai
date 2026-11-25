import fs from 'node:fs';
import path from 'node:path';
import type { EvidenceCheck } from '../../../../contracts/api.ts';

const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const NOT_LOCAL = /^([a-z][a-z0-9+.-]*:|#)/i;
const FIGURE = /([$€£]\s?)?(?<![\w.,])(\d[\d,]*(?:\.\d+)?)(\s?(?:%|percent\b|ms\b|s\b|min\b|h\b|days?\b|years?\b|[kKMG]?B\b|kg\b|km\b|x\b))?/g;

export interface NumberTally { found: number; missing: string[]; unread: number }
export interface Figure { shown: string; value: string }

// Only a number with a unit, a percent or a currency sign counts as a claim; bare counts are left alone.
export function claimedFigures(line: string): Figure[] {
  return [...line.replace(LINK, ' ').matchAll(FIGURE)].filter((m) => m[1] || m[3]).map((m) => ({ shown: m[0].trim(), value: m[2].replace(/,$/, '') }));
}

export function appearsIn(source: string, value: string): boolean {
  const wanted = value.replace(/,/g, '');
  const flat = source.replace(/(?<=\d),(?=\d{3})/g, '');
  return new RegExp(`(?<![\\d.])${wanted.replace(/\./g, '\\.')}(?!\\d|\\.\\d)`).test(flat);
}

export function traceNumbers(root: string, docs: string[], limits: { readBytes: number; textExtensions: string[] }): NumberTally {
  const tally: NumberTally = { found: 0, missing: [], unread: 0 };
  const sources = new Map<string, string | null>();
  const read = (abs: string): string | null => {
    if (!sources.has(abs)) {
      let text: string | null = null;
      if (limits.textExtensions.includes(path.extname(abs).toLowerCase())) { try { text = fs.readFileSync(abs, 'utf8').slice(0, limits.readBytes); } catch { /* unreadable: counted as not checked */ } }
      sources.set(abs, text);
    }
    return sources.get(abs)!;
  };
  for (const file of docs) {
    let text: string;
    try { text = fs.readFileSync(path.join(root, file), 'utf8').slice(0, limits.readBytes); } catch { continue; }
    const dir = path.dirname(path.join(root, file));
    for (const line of text.split(/\r?\n/)) {
      const targets = [...line.matchAll(LINK)].map((m) => m[1].split('#')[0]).filter((t) => t && !NOT_LOCAL.test(t));
      if (!targets.length) continue;
      const cited = targets.map((t) => { try { return read(path.resolve(dir, decodeURIComponent(t))); } catch { return null; } });
      for (const f of claimedFigures(line)) {
        if (cited.every((s) => s === null)) tally.unread++;
        else if (cited.some((s) => s !== null && appearsIn(s, f.value))) tally.found++;
        else tally.missing.push(`${file}: ${f.shown}`);
      }
    }
  }
  return tally;
}

export function numbersCheck(t: NumberTally, shown: number): EvidenceCheck | null {
  const total = t.found + t.missing.length + t.unread;
  if (!total) return null;
  const tail = `${t.unread ? ` ${t.unread} not checked: the cited source is not a text file or could not be read.` : ''} Only the figure is matched, not what it measures.`;
  if (t.missing.length) {
    const list = t.missing.slice(0, shown).join(', ') + (t.missing.length > shown ? ` and ${t.missing.length - shown} more` : '');
    return { id: 'numbers', verdict: 'warn', reason: `${t.missing.length} of ${total} figures next to a file citation do not appear in the cited file: ${list}. ${t.found} found.${tail}` };
  }
  if (!t.found) return { id: 'numbers', verdict: 'warn', reason: `${t.unread} figures next to a file citation were not checked: the cited source is not a text file or could not be read.` };
  return { id: 'numbers', verdict: 'pass', reason: `${t.found} of ${total} figures next to a file citation appear in the cited file.${tail}` };
}
