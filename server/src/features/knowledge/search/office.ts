import path from 'node:path';
import { loadConfig } from '../../../shared/config.ts';
import type { Unit } from './units.ts';
import { ZipReader } from '../../../shared/zip.ts';
import { attr, decode, elements, textOf } from '../../../shared/office-xml.ts';

function docx(zip: ZipReader, headingChars: number): Unit[] {
  const xml = zip.text('word/document.xml');
  if (xml === null) throw new Error('word/document.xml is missing');
  const units: Unit[] = [];
  let heading: string | null = null;
  let index = 0;
  for (const para of xml.split('</w:p>')) {
    const text = textOf(para.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>'), 'w:t').trim();
    if (!text) continue;
    index++;
    const style = /<w:pStyle w:val="([^"]*)"/.exec(para)?.[1] ?? '';
    if (/^(heading|title)/i.test(style)) heading = text.slice(0, headingChars);
    units.push({ text, location: heading ? `section ${heading}` : `paragraph ${index}`, group: heading ?? '' });
  }
  return units;
}

function sheets(zip: ZipReader): { name: string; file: string }[] {
  const workbook = zip.text('xl/workbook.xml') ?? '';
  const rels = zip.text('xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map([...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? '']));
  const listed = [...workbook.matchAll(/<sheet\s[^>]*>/g)].flatMap((m) => {
    const target = targets.get(attr(m[0], 'r:id') ?? '');
    if (!target) return [];
    const file = target.startsWith('/') ? target.slice(1) : path.posix.join('xl', target);
    return [{ name: decode(attr(m[0], 'name') ?? file), file }];
  });
  return listed.length ? listed : zip.names().filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).map((file) => ({ name: path.posix.basename(file, '.xml'), file }));
}

function xlsx(zip: ZipReader): Unit[] {
  const shared = elements(zip.text('xl/sharedStrings.xml') ?? '', 'si').map((si) => textOf(elements(si.body, 'rPh').reduce((body, ph) => body.replace(ph.body, ''), si.body), 't'));
  const units: Unit[] = [];
  for (const sheet of sheets(zip)) {
    const xml = zip.text(sheet.file);
    if (xml === null) continue;
    for (const row of elements(xml, 'row')) {
      const cells = elements(row.body, 'c').map((c) => {
        const type = attr(c.attrs, 't');
        const body = c.body;
        if (type === 'inlineStr') return textOf(body, 't');
        const value = decode(/<v>([^<]*)<\/v>/.exec(body)?.[1] ?? '');
        return type === 's' ? shared[Number(value)] ?? '' : value;
      }).filter(Boolean);
      if (cells.length) units.push({ text: cells.join(' | '), location: `sheet ${sheet.name}, row ${attr(row.attrs, 'r') ?? '?'}`, group: sheet.name });
    }
  }
  return units;
}

function pptx(zip: ZipReader): Unit[] {
  const slides = zip.names().map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n)).filter((m): m is RegExpExecArray => !!m).sort((a, b) => Number(a[1]) - Number(b[1]));
  return slides.flatMap((m) => {
    const xml = zip.text(m[0]) ?? '';
    return xml.split('</a:p>').map((p) => textOf(p, 'a:t').trim()).filter(Boolean).map((text) => ({ text, location: `slide ${m[1]}`, group: m[1] }));
  });
}

const READERS: Record<string, (zip: ZipReader, headingChars: number) => Unit[]> = { docx, xlsx, pptx };
export const OFFICE_TYPES = new Set(Object.keys(READERS));

export function officeUnits(type: string, buf: Buffer, maxInflatedBytes: number, headingChars = loadConfig().knowledgeHeadingChars): Unit[] {
  return READERS[type](new ZipReader(buf, maxInflatedBytes), headingChars);
}
