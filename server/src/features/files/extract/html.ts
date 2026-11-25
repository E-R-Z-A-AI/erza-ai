import type * as Htmlparser2 from 'htmlparser2';
import { readText } from './text.ts';
import type { ParseFormat, Parsed } from './types.ts';

const DROPPED = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'template', 'svg', 'math', 'head', 'textarea', 'select']);
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'blockquote', 'ul', 'ol', 'table', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SAFE_LINK = /^(https?:|mailto:)/i;
// A stray closing tag is matched against the nearest open elements only, so hostile nesting stays linear.
const CLOSE_SEARCH = 64;

interface Open { name: string; skip: boolean; mark: number; href: string | null }

// The tokenizer alone, with ERZA's own flat stack: the library's tree builder is quadratic on deep nesting.
// Nothing is fetched, run or resolved; links keep their text and a plain web or mail address.
export function html(lib: typeof Htmlparser2, path: string, format: ParseFormat): Parsed {
  const md = format === 'markdown';
  const src = readText(path);
  const parts: string[] = [];
  const stack: Open[] = [];
  let skipping = 0;
  let row: string[] | null = null;
  let cell: number | null = null;
  let rows = 0;
  let tag = '';
  let attrs: Record<string, string> = {};
  let attrName = '';
  let attrValue = '';
  const block = () => { if (parts.length && !parts[parts.length - 1].endsWith('\n\n')) parts.push('\n\n'); };
  const text = (t: string) => { if (!skipping) parts.push(t); };

  const open = (name: string, a: Record<string, string>) => {
    const hidden = 'hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? '');
    const skip = skipping > 0 || DROPPED.has(name) || hidden;
    if (!skip) {
      if (BLOCKS.has(name)) block();
      if (md && /^h[1-6]$/.test(name)) parts.push(`${'#'.repeat(Number(name[1]))} `);
      if (name === 'li' && md) parts.push('- ');
      if (name === 'br') parts.push('\n');
      if (name === 'table') rows = 0;
      if (name === 'tr') row = [];
      if ((name === 'td' || name === 'th') && row) cell = parts.length;
      if (md && name === 'pre') parts.push('```\n');
    }
    if (VOID.has(name)) return;
    if (skip) skipping++;
    const href = name === 'a' && SAFE_LINK.test((a.href ?? '').trim()) ? a.href.trim() : null;
    stack.push({ name, skip, mark: parts.length, href });
  };

  const closeTop = () => {
    const o = stack.pop()!;
    if (o.skip) { skipping--; return; }
    const name = o.name;
    if (md && name === 'a' && o.href) { const inner = parts.splice(o.mark).join('').trim(); parts.push(`[${inner}](${o.href.replace(/[()\s]/g, encodeURIComponent)})`); }
    if ((name === 'td' || name === 'th') && row && cell !== null) { row.push(parts.splice(cell).join('').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')); cell = null; }
    if (name === 'tr' && row) { parts.push(md ? `| ${row.join(' | ')} |\n` : `${row.join(' | ')}\n`); if (md && rows++ === 0) parts.push(`| ${row.map(() => '---').join(' | ')} |\n`); row = null; }
    if (md && name === 'pre') parts.push('\n```');
    if (BLOCKS.has(name)) block();
  };

  const close = (name: string) => {
    const floor = Math.max(0, stack.length - CLOSE_SEARCH);
    for (let i = stack.length - 1; i >= floor; i--) if (stack[i].name === name) { while (stack.length > i) closeTop(); return; }
  };

  const tokenizer = new lib.Tokenizer({ decodeEntities: true }, {
    onopentagname: (s, e) => { tag = src.slice(s, e).toLowerCase(); attrs = {}; },
    onattribname: (s, e) => { attrName = src.slice(s, e).toLowerCase(); attrValue = ''; },
    onattribdata: (s, e) => { attrValue += src.slice(s, e); },
    onattribentity: (cp) => { attrValue += String.fromCodePoint(cp); },
    onattribend: () => { if (!(attrName in attrs)) attrs[attrName] = attrValue; },
    onopentagend: () => open(tag, attrs),
    onselfclosingtag: () => { open(tag, attrs); if (!VOID.has(tag)) close(tag); },
    onclosetag: (s, e) => close(src.slice(s, e).toLowerCase()),
    ontext: (s, e) => text(src.slice(s, e).replace(/\s+/g, ' ')),
    ontextentity: (cp) => text(String.fromCodePoint(cp)),
    oncomment: () => {}, oncdata: () => {}, ondeclaration: () => {}, onprocessinginstruction: () => {}, onend: () => {},
  });
  tokenizer.write(src);
  tokenizer.end();
  while (stack.length) closeTop();
  return { text: parts.join('').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), pages: null };
}
