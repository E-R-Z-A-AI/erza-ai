import { ZipReader } from '../../../shared/zip.ts';
import { attr, decode, elements, textOf } from '../../../shared/office-xml.ts';
import type { ParseFormat, Parsed } from './types.ts';

const runText = (xml: string, tag: string) => textOf(xml.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>'), tag).trim();
const row = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
const table = (rows: string[][]) => rows.length ? [row(rows[0]), row(rows[0].map(() => '---')), ...rows.slice(1).map(row)].join('\n') : '';

export function docx(zip: ZipReader, format: ParseFormat): Parsed {
  const xml = zip.text('word/document.xml');
  if (xml === null) throw new Error('word/document.xml is missing');
  const blocks: string[] = [];
  const body = elements(xml, 'w:body')[0]?.body ?? xml;
  for (const part of body.split(/(<w:tbl>[\s\S]*?<\/w:tbl>)/)) {
    if (part.startsWith('<w:tbl>')) {
      const rows = elements(part, 'w:tr').map((tr) => elements(tr.body, 'w:tc').map((tc) => runText(tc.body, 'w:t')));
      blocks.push(format === 'markdown' ? table(rows) : rows.map((r) => r.join(' | ')).join('\n'));
      continue;
    }
    for (const para of part.split('</w:p>')) {
      const text = runText(para, 'w:t');
      if (!text) continue;
      const level = /<w:pStyle w:val="(?:Heading|heading)(\d)"/.exec(para)?.[1] ?? (/<w:pStyle w:val="Title"/.test(para) ? '1' : null);
      blocks.push(format === 'markdown' && level ? `${'#'.repeat(Number(level))} ${text}` : text);
    }
  }
  return { text: blocks.join('\n\n'), pages: null };
}

function sheetsOf(zip: ZipReader): { name: string; file: string }[] {
  const workbook = zip.text('xl/workbook.xml') ?? '';
  const rels = zip.text('xl/_rels/workbook.xml.rels') ?? '';
  const target = new Map(elements(rels, 'Relationship').map((r) => [attr(r.attrs, 'Id'), attr(r.attrs, 'Target')]));
  return elements(workbook, 'sheet').flatMap((s) => {
    const t = target.get(attr(s.attrs, 'r:id'));
    return t ? [{ name: decode(attr(s.attrs, 'name') ?? 'Sheet'), file: t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}` }] : [];
  });
}

const column = (ref: string) => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Formulas are never evaluated: the cached value is read.
export function xlsx(zip: ZipReader, format: ParseFormat, only?: string): Parsed {
  const shared = elements(zip.text('xl/sharedStrings.xml') ?? '', 'si').map((si) => textOf(elements(si.body, 'rPh').reduce((b, ph) => b.replace(ph.body, ''), si.body), 't'));
  const sheets = sheetsOf(zip).filter((s) => !only || s.name === only).map(({ name, file }) => {
    const rows = elements(zip.text(file) ?? '', 'row').map((r) => {
      const cells: string[] = [];
      for (const c of elements(r.body, 'c')) {
        const t = attr(c.attrs, 't');
        const v = textOf(c.body, 'v');
        cells[column(attr(c.attrs, 'r') ?? 'A')] = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? textOf(c.body, 't') : decode(v);
      }
      return Array.from(cells, (x) => x ?? '');
    });
    return { name, rows };
  });
  if (only && !sheets.length) throw new Error(`There is no sheet "${only}".`);
  const text = sheets.map((s) => `${format === 'markdown' ? '## ' : ''}${s.name}\n${format === 'markdown' ? table(s.rows) : s.rows.map((r) => r.join(' | ')).join('\n')}`).join('\n\n');
  return { text, json: { sheets }, pages: null };
}

export function pptx(zip: ZipReader, format: ParseFormat): Parsed {
  const slides = zip.names().map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n)).filter((m): m is RegExpExecArray => !!m).sort((a, b) => Number(a[1]) - Number(b[1]));
  const text = slides.map((m, i) => {
    const paras = elements(zip.text(m[0]) ?? '', 'a:p').map((p) => textOf(p.body, 'a:t').trim()).filter(Boolean);
    return `${format === 'markdown' ? `## Slide ${i + 1}\n` : ''}${paras.join('\n')}`;
  }).join('\n\n');
  return { text, pages: slides.length };
}
