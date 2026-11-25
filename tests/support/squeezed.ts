// Runs in the page (page.evaluate): finds text squeezed into a sliver, which no overflow check sees.
export function detectSqueezed(): string[] {
  const out: string[] = [];
  const CHAR = 0.5;
  const shown = (el: Element) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && r.width > 2 && r.height > 2;
  };
  const label = (el: Element) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} "${(el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!el || !text || ['SCRIPT', 'STYLE', 'OPTION', 'PRE', 'CODE', 'TEXTAREA'].includes(el.tagName) || el.closest('[aria-hidden="true"], [data-volatile], .sr-only, details:not([open]) > :not(summary), pre, code') || !shown(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const tops = [...new Set(rects.map((r) => Math.round(r.top / 3)))];
    const lines = tops.length;
    const width = Math.max(...rects.map((r) => r.width));
    const size = parseFloat(getComputedStyle(el).fontSize) || 14;
    const words = text.split(' ').filter(Boolean);
    if (words.length >= 4 && lines >= 3 && (width / (size * CHAR) < 10 || lines >= words.length * 0.75)) {
      out.push(`squeezed text (${words.length} words on ${lines} lines, ${Math.round(width)}px wide): ${label(el)}`);
      continue;
    }
    if (text.length >= 4 && lines >= 3 && text.length / lines <= 2.5 && !/\s/.test(text)) {
      out.push(`one character per line: ${label(el)}`);
      continue;
    }
    const raw = n.textContent ?? '';
    for (const m of raw.matchAll(/\p{L}{5,}/gu)) {
      const r = document.createRange();
      r.setStart(n, m.index!);
      r.setEnd(n, m.index! + m[0].length);
      if (new Set([...r.getClientRects()].map((q) => Math.round(q.top / 3))).size > 1) {
        out.push(`word broken across lines "${m[0]}": ${label(el.closest('td, th, button, label, a') ?? el)}`);
        break;
      }
    }
  }
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    const cs = getComputedStyle(el);
    if (!/hidden|clip/.test(cs.overflowX) || (cs.textOverflow === 'ellipsis' && [...el.children].every((c) => getComputedStyle(c).display === 'inline')) || cs.webkitLineClamp !== 'none' || el.scrollWidth <= el.clientWidth + 3 || el.clientWidth < 8) continue;
    if (!(el.textContent ?? '').trim() || el.closest('[aria-hidden="true"], [data-volatile], .sr-only, .react-flow') || !shown(el)) continue;
    if ([...el.children].some((c) => /auto|scroll/.test(getComputedStyle(c).overflowX)) || el.querySelector('svg, img, canvas') && !(el.textContent ?? '').trim()) continue;
    out.push(`clipped text (${el.scrollWidth} > ${el.clientWidth}): ${label(el)}`);
  }
  return [...new Set(out)];
}
