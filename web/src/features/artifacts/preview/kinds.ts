// How a file is shown. Rendered kinds also have a source view when the file is text.
export type PreviewKind = 'markdown' | 'html' | 'image' | 'pdf' | 'table' | 'json' | 'text' | 'none';
export type ReaderMode = 'rendered' | 'source' | 'changes';

const KIND: Record<string, PreviewKind> = {
  md: 'markdown', markdown: 'markdown', html: 'html', htm: 'html', pdf: 'pdf', csv: 'table', tsv: 'table', json: 'json',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', avif: 'image', bmp: 'image', ico: 'image', svg: 'image',
};

export function previewKind(type: string, previewable: boolean): PreviewKind {
  return KIND[type.toLowerCase()] ?? (previewable ? 'text' : 'none');
}

export const hasRendered = (kind: PreviewKind): boolean => kind !== 'text' && kind !== 'none';
// Kinds the browser itself shows, loaded through a short-lived address rather than as text.
export const isFramed = (kind: PreviewKind): boolean => kind === 'html' || kind === 'image' || kind === 'pdf';
