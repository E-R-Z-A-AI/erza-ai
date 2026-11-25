import fs from 'node:fs';
import type * as Unpdf from 'unpdf';
import { pageText, SAFE_PDF_OPTIONS } from '../../../shared/pdf-text.ts';
import type { Parsed } from './types.ts';

export async function pdf(lib: typeof Unpdf, path: string, maxPages: number, minPageChars: number): Promise<Parsed> {
  const doc = await lib.getDocumentProxy(new Uint8Array(fs.readFileSync(path)), SAFE_PDF_OPTIONS);
  try {
    const pages: string[] = [];
    const last = Math.min(doc.numPages, maxPages);
    for (let n = 1; n <= last; n++) {
      const page = await pageText(doc, n);
      if (page.replace(/\s/g, '').length >= minPageChars) pages.push(page.trim());
    }
    return pages.length ? { text: pages.join('\n\n'), pages: doc.numPages } : { text: '', pages: doc.numPages, scanned: true };
  } finally { await doc.loadingTask.destroy().catch(() => undefined); }
}
