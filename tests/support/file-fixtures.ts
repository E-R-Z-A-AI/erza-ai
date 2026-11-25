import { zip, type ZipMember } from './knowledge.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function docxFile(paragraphs: { text: string; heading?: number }[], table?: string[][], extra: ZipMember[] = []): Buffer {
  const paras = paragraphs.map((p) => `<w:p>${p.heading ? `<w:pPr><w:pStyle w:val="Heading${p.heading}"/></w:pPr>` : ''}<w:r><w:t>${esc(p.text)}</w:t></w:r></w:p>`).join('');
  const tbl = table ? `<w:tbl>${table.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:p><w:r><w:t>${esc(c)}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>` : '';
  return zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: `<w:document><w:body>${paras}${tbl}</w:body></w:document>` }, ...extra]);
}

export function xlsxFile(sheets: { name: string; rows: string[][] }[]): Buffer {
  const strings: string[] = [];
  const idx = (s: string) => { const i = strings.indexOf(s); return i >= 0 ? i : strings.push(s) - 1; };
  const members: ZipMember[] = sheets.map((s, n) => ({
    name: `xl/worksheets/sheet${n + 1}.xml`,
    data: `<worksheet><sheetData>${s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => (/^\d+$/.test(c) ? `<c r="${String.fromCharCode(65 + ci)}${ri + 1}"><f>1+1</f><v>${c}</v></c>` : `<c r="${String.fromCharCode(65 + ci)}${ri + 1}" t="s"><v>${idx(c)}</v></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`,
  }));
  return zip([
    { name: 'xl/workbook.xml', data: `<workbook><sheets>${sheets.map((s, n) => `<sheet name="${esc(s.name)}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships>${sheets.map((_, n) => `<Relationship Id="rId${n + 1}" Target="worksheets/sheet${n + 1}.xml"/>`).join('')}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>` },
    ...members,
  ]);
}

export function pptxFile(slides: string[][]): Buffer {
  return zip([{ name: 'ppt/presentation.xml', data: '<p:presentation/>' }, ...slides.map((paras, i) => ({ name: `ppt/slides/slide${i + 1}.xml`, data: `<p:sld>${paras.map((t) => `<a:p><a:r><a:t>${esc(t)}</a:t></a:r></a:p>`).join('')}</p:sld>` }))]);
}

// A one-page PDF with a Helvetica text line and a correct cross-reference table.
export function pdfFile(lines: string[]): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td 22 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export const scannedPdf = () => pdfFile([]);
