import fs from 'node:fs';
import { getDocumentProxy } from 'unpdf';
import { resolveInside } from '../../../shared/paths.ts';
import { pageText, SAFE_PDF_OPTIONS } from '../../../shared/pdf-text.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { Extracted, ExtractLimits } from './extract.ts';

export const SCANNED_PDF = 'Scanned PDF: set up OCR in Models';

export type PdfRead = Extracted | { scanned: true };

async function readPages(data: Uint8Array, limits: ExtractLimits, deadline: number): Promise<PdfRead> {
  const pdf = await getDocumentProxy(data, SAFE_PDF_OPTIONS);
  try {
    const units: { text: string; location: string; group: string }[] = [];
    const last = Math.min(pdf.numPages, limits.pdfMaxPages);
    for (let n = 1; n <= last; n++) {
      if (Date.now() > deadline) return { skip: `Reading stopped at page ${n - 1} of ${pdf.numPages}: over the time limit` };
      const page = await pageText(pdf, n);
      if (page.replace(/\s/g, '').length < limits.pdfMinPageChars) continue;
      for (const text of redactSecrets(page).text.split(/\r\n|\r|\n/)) units.push({ text, location: `page ${n}`, group: String(n) });
    }
    return units.length ? { units } : { scanned: true };
  } finally { await pdf.loadingTask.destroy().catch(() => undefined); }
}

export async function pdfUnits(root: string, relative: string, bytes: number, limits: ExtractLimits): Promise<PdfRead> {
  if (bytes > limits.maxFileBytes) return { skip: `Larger than the ${Math.round(limits.maxFileBytes / 1_000_000)} MB limit` };
  let buf: Buffer;
  try {
    buf = fs.readFileSync(resolveInside(root, relative));
  } catch (error) {
    return { skip: `Could not be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, transient: true };
  }
  if (buf.length > limits.maxFileBytes) return { skip: `Larger than the ${Math.round(limits.maxFileBytes / 1_000_000)} MB limit` };
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<PdfRead>((resolve) => { timer = setTimeout(() => resolve({ skip: 'Reading took longer than the time limit' }), limits.pdfTimeoutMs); });
  try {
    return await Promise.race([readPages(new Uint8Array(buf), limits, Date.now() + limits.pdfTimeoutMs), timeout]);
  } catch (error) {
    const e = error as Error;
    return { skip: e.name === 'PasswordException' ? 'Encrypted PDF: remove the password to search it' : `Could not read this PDF: ${e.message}` };
  } finally { clearTimeout(timer); }
}
