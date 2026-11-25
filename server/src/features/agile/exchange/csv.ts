import { HttpError } from '../../../shared/http.ts';

const FORMULA = /^'*[=+\-@\t\r]/;
const UNPREFIX = /^'+[=+\-@\t\r]/;

export const guardCell = (value: string): string => (FORMULA.test(value) ? `'${value}` : value);
export const unguardCell = (value: string): string => (UNPREFIX.test(value) ? value.slice(1) : value);

const quote = (cell: string): string => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

export function writeCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows.map((r) => r.map(guardCell))].map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

export interface ParsedCsv { header: string[]; rows: string[][] }

// RFC 4180 reader; refuses past maxRows without reading the rest.
export function readCsv(text: string, maxRows: number): ParsedCsv {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0] !== '') {
      if (out.length > maxRows) throw new HttpError(`This file has more than ${maxRows} rows.`, 413);
      out.push(row);
    }
    row = [];
    started = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      continue;
    }
    if (ch === '"' && !started) { quoted = true; started = true; } else if (ch === ',') { row.push(cell); cell = ''; started = false; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; endRow(); } else { cell += ch; started = true; }
  }
  if (quoted) throw new HttpError('The file ends inside a quoted cell. Check the quotes and try again.');
  if (cell !== '' || row.length) endRow();
  const [header, ...rows] = out;
  if (!header) throw new HttpError('The file is empty.');
  return { header: header.map((h) => h.trim()), rows };
}
