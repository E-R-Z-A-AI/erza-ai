import type { ReviewAnchor } from '../../../../../contracts/api.ts';
import { anchorAt, sourceRange } from './anchor.ts';

// Text offsets inside an element: the length of all text before a point. Line numbers are drawn by CSS, so they
// are not text and never count.
function offsetOf(root: Node, node: Node, offset: number): number {
  if (node.nodeType !== Node.TEXT_NODE) {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(node, offset);
    return range.toString().length;
  }
  let total = 0;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n === node) return total + offset;
    total += n.textContent?.length ?? 0;
  }
  return total;
}

// The selection inside an element, as offsets into its text; null when nothing there is selected.
export function selectedIn(root: HTMLElement): [number, number] | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const start = offsetOf(root, range.startContainer, range.startOffset);
  const end = offsetOf(root, range.endContainer, range.endOffset);
  return end > start ? [start, end] : null;
}

// The selected passage as an anchor in the file's source. In the source view the element's text is the source; in
// rendered Markdown the passage is found in the source by its characters and the text around it.
export function anchorFromSelection(root: HTMLElement, source: string, rendered: boolean, context: number): ReviewAnchor | null {
  const at = selectedIn(root);
  if (!at) return null;
  const text = root.textContent ?? '';
  const range = rendered ? sourceRange(source, text, at[0], at[1], context) : at;
  if (!range) return null;
  const trimmedStart = range[0] + (source.slice(range[0], range[1]).length - source.slice(range[0], range[1]).trimStart().length);
  const trimmedEnd = range[1] - (source.slice(range[0], range[1]).length - source.slice(range[0], range[1]).trimEnd().length);
  return trimmedEnd > trimmedStart ? anchorAt(source, trimmedStart, trimmedEnd, context) : null;
}

// A DOM range over [start, end) of an element's text, to mark a passage.
export function domRange(root: HTMLElement, start: number, end: number): Range | null {
  const range = document.createRange();
  let total = 0;
  let begun = false;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const length = n.textContent?.length ?? 0;
    if (!begun && start <= total + length) { range.setStart(n, start - total); begun = true; }
    if (begun && end <= total + length) { range.setEnd(n, end - total); return range; }
    total += length;
  }
  return null;
}
