import type { Block, ParsedDoc } from './parse.ts';

// A chunk never crosses a section; context is what is embedded and word-indexed: the title and section path first,
// so a passage that never names its subject is still found by it.
export interface Chunk { title: string; section: string; page: number | null; pageTo: number | null; text: string; context: string }

const pathOf = (section: string[]) => section.join(' > ');

export function chunksOf(doc: ParsedDoc, maxChars: number): Chunk[] {
  const chunks: Chunk[] = [];
  let parts: Block[] = [];
  let size = 0;
  const flush = () => {
    if (!parts.length) return;
    const text = parts.map((p) => p.text).join('\n');
    const pages = parts.map((p) => p.page).filter((p): p is number => p !== null);
    const section = pathOf(parts[0].section);
    chunks.push({ title: doc.title, section, page: pages.length ? Math.min(...pages) : null, pageTo: pages.length ? Math.max(...pages) : null, text, context: [doc.title, section, text].filter(Boolean).join('\n') });
    parts = [];
    size = 0;
  };
  for (const block of doc.blocks) {
    if (parts.length && (pathOf(block.section) !== pathOf(parts[0].section) || size + block.text.length > maxChars)) flush();
    // A block longer than a chunk is cut at sentence ends, or hard where it has none.
    if (block.text.length > maxChars) {
      for (const piece of block.text.match(new RegExp(`[\\s\\S]{1,${maxChars}}(?=[.!?؟。]\\s|$)|[\\s\\S]{1,${maxChars}}`, 'g')) ?? []) {
        parts = [{ ...block, text: piece.trim() }];
        flush();
      }
      continue;
    }
    parts.push(block);
    size += block.text.length + 1;
  }
  flush();
  return chunks;
}
