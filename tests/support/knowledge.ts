import fs from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { knowledgeSearchRoutes } from '../../server/src/features/knowledge/index.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import type { TestApp } from './app.ts';

// The search routes mounted over a test app's own services, with the composition root's error mapping,
// so they can be exercised before (and independently of) their wiring into app.ts.
export function searchApi(app: TestApp) {
  const hono = new Hono();
  hono.onError((error, c) => (error instanceof HttpError ? c.json({ error: error.message }, error.status as ContentfulStatusCode) : c.json({ error: error.message }, 500)));
  hono.route('/', knowledgeSearchRoutes({ config: app.config, registry: app.registry, artifacts: app.services.artifacts, models: app.services.models, sessionActivity: (id) => app.sessions.activity(id) }));
  return async <T>(url: string, method = 'GET'): Promise<{ status: number; body: T }> => {
    const response = await hono.request(url, { method });
    return { status: response.status, body: (await response.json()) as T };
  };
}

export interface ZipMember { name: string; data: string | Buffer; method?: number; flags?: number; declaredSize?: number }

export function zip(members: ZipMember[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const m of members) {
    const raw = Buffer.isBuffer(m.data) ? m.data : Buffer.from(m.data, 'utf8');
    const method = m.method ?? 8;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const name = Buffer.from(m.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(m.flags ?? 0, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(m.declaredSize ?? raw.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(m.flags ?? 0, 8); central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(m.declaredSize ?? raw.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function docx(paragraphs: { text: string; style?: string }[]): Buffer {
  const body = paragraphs.map((p) => `<w:p>${p.style ? `<w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${esc(p.text)}</w:t></w:r></w:p>`).join('');
  return zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${body}</w:body></w:document>` }]);
}

export function xlsx(sheets: { name: string; rows: string[][] }[]): Buffer {
  const strings: string[] = [];
  const index = (s: string) => { const i = strings.indexOf(s); return i >= 0 ? i : strings.push(s) - 1; };
  const members: ZipMember[] = sheets.map((sheet, n) => ({
    name: `xl/worksheets/sheet${n + 1}.xml`,
    data: `<worksheet><sheetData>${sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => (/^\d+(\.\d+)?$/.test(cell) ? `<c r="${String.fromCharCode(65 + c)}${r + 1}"><v>${cell}</v></c>` : `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="s"><v>${index(cell)}</v></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`,
  }));
  members.push(
    { name: 'xl/workbook.xml', data: `<workbook><sheets>${sheets.map((s, n) => `<sheet name="${esc(s.name)}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships>${sheets.map((_, n) => `<Relationship Id="rId${n + 1}" Type="worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join('')}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>` },
  );
  return zip(members);
}

export function pptx(slides: string[][]): Buffer {
  return zip(slides.map((lines, n) => ({ name: `ppt/slides/slide${n + 1}.xml`, data: `<p:sld><p:txBody>${lines.map((l) => `<a:p><a:r><a:t>${esc(l)}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sld>` })));
}

const AR = 'السوق الميزانية التسويق العملاء المبيعات الخطة التقرير المشروع الإدارة الحملة المنتج الأسعار الجودة التوزيع المنافسين الاستبيان النتائج الأهداف الموظفين التدريب العقد المورد الشحن الفاتورة الضريبة الربع السنة الاجتماع القرار المخاطر'.split(' ');
const EN = 'market budget marketing customers sales plan report project management campaign product prices quality distribution competitors survey results goals staff training contract supplier shipping invoice tax quarter year meeting decision risks'.split(' ');

// A deterministic folder of mixed Arabic and English notes, about `bytes` each, for scale measurements.
export function generateCorpus(root: string, files: number, bytes: number): void {
  let seed = 42;
  const next = () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0; return seed >>> 16; };
  const word = () => (next() % 2 ? AR : EN)[next() % AR.length];
  for (let i = 0; i < files; i++) {
    const lines: string[] = [`# Note ${i} ملاحظة`];
    let size = 0;
    while (size < bytes) {
      const line = Array.from({ length: 12 }, word).join(' ') + (next() % 50 === 0 ? ` code${i}x` : '') + '.';
      lines.push(line);
      size += Buffer.byteLength(line) + 1;
    }
    const file = `${root}/folder-${i % 50}/note-${i}.md`;
    if (i < 50) fs.mkdirSync(`${root}/folder-${i}`, { recursive: true });
    fs.writeFileSync(file, `${lines.join('\n')}\nunique${i}marker\n`);
  }
  fs.writeFileSync(`${root}/report.docx`, docx([{ text: 'Annual report', style: 'Heading1' }, { text: 'التقرير السنوي للمبيعات والأرباح unique-docx' }]));
  fs.writeFileSync(`${root}/budget.xlsx`, xlsx([{ name: 'Budget', rows: [['Item', 'Cost'], ['Ads unique-xlsx', '1200']] }]));
  fs.writeFileSync(`${root}/deck.pptx`, pptx([['Kickoff'], ['Launch plan unique-pptx']]));
}
