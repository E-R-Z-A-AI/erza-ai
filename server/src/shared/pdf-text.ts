import type * as Unpdf from 'unpdf';

type PdfDocument = Awaited<ReturnType<typeof Unpdf.getDocumentProxy>>;

// Eval is off and fonts are not compiled: the defence against script in a hostile font.
export const SAFE_PDF_OPTIONS = { isEvalSupported: false, disableFontFace: true } as Parameters<typeof Unpdf.getDocumentProxy>[1];

export async function pageText(doc: PdfDocument, n: number): Promise<string> {
  const content = await (await doc.getPage(n)).getTextContent();
  return content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('');
}
