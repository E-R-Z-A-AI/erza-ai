import fs from 'node:fs';
import { resolveInside } from '../../../shared/paths.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import { OFFICE_TYPES, officeUnits } from './office.ts';
import type { Unit } from './units.ts';

export type Extracted = { units: Unit[] } | { skip: string; transient?: boolean };
export interface ExtractLimits { maxFileBytes: number; maxInflatedBytes: number; headingChars: number; pdfMaxPages: number; pdfTimeoutMs: number; pdfMinPageChars: number }

export const UNSUPPORTED: Record<string, string> = {
  doc: 'Older Word format: save it as .docx to search it',
  xls: 'Older Excel format: save it as .xlsx to search it',
  ppt: 'Older PowerPoint format: save it as .pptx to search it',
};
const OFFICE_NAME: Record<string, string> = { docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint deck' };
export const NOT_TEXT = 'Not a text file';

function decodeText(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  if (buf.includes(0)) return null;
  return buf.toString('utf8').replace(/^﻿/, '');
}

// Tags go, line breaks stay, so line numbers still point at the source.
const keepLines = (s: string) => s.replace(/[^\n]/g, '');
const stripHtml = (s: string) => s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, keepLines).replace(/<!--[\s\S]*?-->/g, keepLines).replace(/<[^>]*>/g, (m) => keepLines(m) || ' ');

function textUnits(text: string): Unit[] {
  // shortcut: a multi-line private key collapses to one line when hidden, so later line numbers shift by its height.
  return redactSecrets(text).text.split(/\r\n|\r|\n/).map((line, i) => ({ text: line, location: `line ${i + 1}`, group: '' }));
}

export function extract(root: string, relative: string, type: string, bytes: number, limits: ExtractLimits): Extracted {
  if (Object.hasOwn(UNSUPPORTED, type)) return { skip: UNSUPPORTED[type] };
  const tooBig = { skip: `Larger than the ${limits.maxFileBytes >= 1_000_000 ? `${Math.round(limits.maxFileBytes / 1_000_000)} MB` : `${Math.round(limits.maxFileBytes / 1_000)} KB`} limit` };
  if (bytes > limits.maxFileBytes) return tooBig;
  let buf: Buffer;
  try {
    buf = fs.readFileSync(resolveInside(root, relative));
  } catch (error) {
    return { skip: `Could not be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, transient: true };
  }
  if (buf.length > limits.maxFileBytes) return tooBig;
  if (OFFICE_TYPES.has(type)) {
    try {
      return { units: officeUnits(type, buf, limits.maxInflatedBytes, limits.headingChars).map((u) => ({ ...u, text: redactSecrets(u.text).text })) };
    } catch (error) {
      return { skip: `Could not read this ${OFFICE_NAME[type]}: ${(error as Error).message}` };
    }
  }
  const text = decodeText(buf);
  if (text === null) return { skip: NOT_TEXT };
  return { units: textUnits(type === 'html' || type === 'htm' ? stripHtml(text) : text) };
}
