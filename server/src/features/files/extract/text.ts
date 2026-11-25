import fs from 'node:fs';
import type { FileKind } from '../../../../../contracts/files.ts';
import { csvObjects, parseCsv } from './csv.ts';
import type { ParseFormat, Parsed } from './types.ts';

export function readText(path: string): string {
  const buf = fs.readFileSync(path);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

export function plain(kind: FileKind, path: string, format: ParseFormat): Parsed {
  const text = readText(path);
  if (kind === 'csv') {
    const rows = parseCsv(text);
    return { text: rows.map((r) => r.join(' | ')).join('\n'), ...(format === 'json' ? { json: csvObjects(rows) } : {}), pages: null };
  }
  if (kind === 'json') return { text, json: JSON.parse(text) as unknown, pages: null };
  return { text, pages: null };
}
