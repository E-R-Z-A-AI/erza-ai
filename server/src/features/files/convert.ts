import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileKind, FileRef } from '../../../../contracts/files.ts';
import type { Scope } from '../access/index.ts';
import type { ParseHost } from './extract/host.ts';
import type { ExtractLimits, Extractor } from './extract/service.ts';
import type { FileOrigin, FileStore } from './port.ts';

export const CONVERT_PAIRS = ['csv>json', 'json>csv', 'json>md', 'html>md', 'md>txt', 'xlsx>csv'] as const;
export type ConvertPair = (typeof CONVERT_PAIRS)[number];
export interface ConvertRequest { scope: Scope; pair: ConvertPair; source: FileRef | string | unknown[] | Record<string, unknown>; as: 'file' | 'value'; name?: string; sheet?: string; origin?: FileOrigin; signal: AbortSignal }
export interface Converted { value?: unknown; file?: FileRef; untrusted: true; truncated: boolean }
export interface Converter { convert(req: ConvertRequest): Promise<Converted> }
export interface ConverterDeps { store: FileStore; extractor: Extractor; host: ParseHost; limits: ExtractLimits }

const OUT: Record<ConvertPair, { ext: string; mime: string }> = {
  'csv>json': { ext: 'json', mime: 'application/json' }, 'json>csv': { ext: 'csv', mime: 'text/csv' }, 'json>md': { ext: 'md', mime: 'text/markdown' },
  'html>md': { ext: 'md', mime: 'text/markdown' }, 'md>txt': { ext: 'txt', mime: 'text/plain' }, 'xlsx>csv': { ext: 'csv', mime: 'text/csv' },
};

const isRef = (v: unknown): v is FileRef => !!v && typeof v === 'object' && typeof (v as FileRef).fileId === 'string' && typeof (v as FileRef).name === 'string';

// A spreadsheet runs a cell that starts with = + - @ as a formula; such text gets a leading quote.
const cellOf = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v) : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const rowsToCsv = (rows: unknown[][]): string => rows.map((r) => r.map(cellOf).join(',')).join('\r\n');

const keysOf = (rows: Record<string, unknown>[]): string[] => [...new Set(rows.flatMap((r) => Object.keys(r)))];
const objects = (value: unknown): Record<string, unknown>[] => {
  const list = Array.isArray(value) ? value : [value];
  if (!list.every((r) => r && typeof r === 'object' && !Array.isArray(r))) throw new Error('This conversion needs a list of objects.');
  return list as Record<string, unknown>[];
};
const mdCell = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function jsonToMarkdown(value: unknown): string {
  const rows = objects(value);
  const keys = keysOf(rows);
  return [`| ${keys.map(mdCell).join(' | ')} |`, `| ${keys.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${keys.map((k) => mdCell(r[k] ?? '')).join(' | ')} |`)].join('\n');
}

// Bounded spans keep every pass linear on hostile text: markup marks go, the words stay.
export const markdownToText = (md: string): string => md
  .replace(/^```[^\n]*$/gm, '')
  .replace(/!\[([^\]\n]{0,300})\]\([^)\n]{0,2000}\)/g, '$1')
  .replace(/\[([^\]\n]{0,300})\]\(([^)\n]{0,2000})\)/g, '$1 ($2)')
  .replace(/^#{1,6}[ \t]+/gm, '')
  .replace(/^>[ \t]?/gm, '')
  .replace(/(\*\*|__|\*|_|`|~~)/g, '');

// Every hostile format is parsed by the parse child; JSON already is data, and markdown is only stripped of marks.
export class FileConverter implements Converter {
  private readonly d: ConverterDeps;
  constructor(deps: ConverterDeps) { this.d = deps; }

  private async parsed(req: ConvertRequest, kind: FileKind, format: 'markdown' | 'json' | 'text'): Promise<{ text: string; json?: unknown; truncated: boolean }> {
    if (isRef(req.source)) return this.d.extractor.extract({ scope: req.scope, file: req.source, format, ...(req.sheet ? { sheet: req.sheet } : {}), signal: req.signal });
    if (typeof req.source !== 'string') throw new Error(`${req.pair} needs a file or text.`);
    if (kind === 'xlsx') throw new Error('xlsx>csv needs a file.');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-convert-'));
    try {
      const file = path.join(dir, `in.${kind}`);
      fs.writeFileSync(file, req.source);
      const { limits } = this.d;
      return await this.d.host.parse({ kind, path: file, format, maxChars: limits.chars, maxPages: limits.maxPages, minPageChars: limits.minPageChars, maxInflatedBytes: limits.maxInflatedBytes, maxZipEntries: limits.maxZipEntries }, req.signal);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  private async jsonOf(req: ConvertRequest): Promise<unknown> {
    if (isRef(req.source)) return (await this.parsed(req, 'json', 'json')).json;
    if (typeof req.source === 'string') { try { return JSON.parse(req.source) as unknown; } catch { throw new Error('The text is not JSON.'); } }
    return req.source;
  }

  async convert(req: ConvertRequest): Promise<Converted> {
    if (!CONVERT_PAIRS.includes(req.pair)) throw new Error(`There is no conversion "${String(req.pair)}"; use ${CONVERT_PAIRS.join(', ')}.`);
    let value: unknown;
    let truncated = false;
    switch (req.pair) {
      case 'csv>json': { const r = await this.parsed(req, 'csv', 'json'); value = r.json; truncated = r.truncated; break; }
      case 'html>md': { const r = await this.parsed(req, 'html', 'markdown'); value = r.text; truncated = r.truncated; break; }
      case 'xlsx>csv': {
        const r = await this.parsed(req, 'xlsx', 'json');
        const sheets = (r.json as { sheets?: { rows: string[][] }[] } | undefined)?.sheets ?? [];
        if (!sheets.length) throw new Error('The workbook has no sheet to convert.');
        value = rowsToCsv(sheets[0].rows);
        break;
      }
      case 'md>txt': value = markdownToText(isRef(req.source) ? (await this.parsed(req, 'md', 'text')).text : typeof req.source === 'string' ? req.source : ''); break;
      case 'json>csv': { const rows = objects(await this.jsonOf(req)); const keys = keysOf(rows); value = rowsToCsv([keys, ...rows.map((r) => keys.map((k) => r[k]))]); break; }
      case 'json>md': value = jsonToMarkdown(await this.jsonOf(req)); break;
    }
    const text = typeof value === 'string' ? value : JSON.stringify(value) ?? 'null';
    const cap = this.d.limits.chars;
    if (text.length > cap) {
      truncated = true;
      if (typeof value !== 'string') throw new Error(`The converted data is longer than ${cap} characters.`);
      value = value.slice(0, cap);
    }
    if (req.as === 'value') return { value, untrusted: true, truncated };
    const out = OUT[req.pair];
    const body = new Response(typeof value === 'string' ? value : JSON.stringify(value)).body!;
    const file = await this.d.store.put(req.scope, req.name ?? `converted.${out.ext}`, out.mime, body, req.origin ?? { source: 'step' });
    return { file, untrusted: true, truncated };
  }
}
