import { describe, expect, it } from 'vitest';
import { chunksOf } from '../../server/src/features/documents/chunk.ts';
import { fromDocling, fromText } from '../../server/src/features/documents/parse.ts';
import { answerLanguage, citationsOf, fuse } from '../../server/src/features/documents/service.ts';
import { checkPage, pagesOf, plain, unreverse, vocabulary } from '../../server/src/features/documents/textLayer.ts';
import type { ChunkRow } from '../../server/src/features/documents/store.ts';

const row = (id: string): ChunkRow => ({ id, path: `${id}.pdf`, title: '', section: '', page: 0, page_to: 0, text: id, context: id, vector: [] });

describe('documents: parsing, chunks, fusion and citations', () => {
  it('walks Docling\'s body in reading order, keeping headings as the section path and pages, and tables as rows', () => {
    const doc = {
      body: { children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }, { $ref: '#/groups/0' }, { $ref: '#/texts/4' }, { $ref: '#/tables/0' }] },
      texts: [
        { label: 'title', text: 'موجز القرار', prov: [{ page_no: 1 }] },
        { label: 'section_header', level: 1, text: '1 المشكلة', prov: [{ page_no: 1 }] },
        { label: 'text', text: 'بلغ عدد إنهاءات الخدمة 12', prov: [{ page_no: 1 }] },
        { label: 'page_footer', text: 'page 1', prov: [{ page_no: 1 }] },
        { label: 'section_header', level: 2, text: 'Detail', prov: [{ page_no: 2 }] },
      ],
      groups: [{ label: 'list', children: [{ $ref: '#/texts/2' }, { $ref: '#/texts/3' }] }],
      tables: [{ label: 'table', prov: [{ page_no: 2 }], data: { grid: [[{ text: 'Element' }, { text: 'Mandatory' }], [{ text: 'CompanyCode' }, { text: 'Yes' }], [{ text: '' }, { text: '' }]] } }],
    };
    const parsed = fromDocling(doc, 'file.pdf');
    expect(parsed.title).toBe('موجز القرار');
    expect(parsed.blocks).toEqual([
      { text: 'بلغ عدد إنهاءات الخدمة 12', section: ['1 المشكلة'], page: 1 },
      { text: 'Element | Mandatory\nCompanyCode | Yes', section: ['1 المشكلة', 'Detail'], page: 2 },
    ]);
    expect(fromDocling({ texts: [], body: { children: [{ $ref: '#/texts/9' }] } }, 'x.pdf')).toEqual({ title: 'x.pdf', blocks: [] });
  });

  it('reads Markdown headings as sections, the first top heading as the title', () => {
    const parsed = fromText('# Guide\n\nIntro line.\n\n## Setup\nStep one\ncontinues.\n\n### Keys\nA key.\n', 'g.md', true);
    expect(parsed).toEqual({ title: 'Guide', blocks: [
      { text: 'Intro line.', section: [], page: null },
      { text: 'Step one continues.', section: ['Setup'], page: null },
      { text: 'A key.', section: ['Setup', 'Keys'], page: null },
    ] });
    expect(fromText('# not a heading\nplain', 'n.txt', false).blocks[0].text).toBe('# not a heading plain');
  });

  it('chunks within one section, carries the title and section path, and spans pages', () => {
    const doc = { title: 'Spec', blocks: [
      { text: 'a'.repeat(30), section: ['One'], page: 1 }, { text: 'b'.repeat(30), section: ['One'], page: 2 },
      { text: 'c'.repeat(30), section: ['One'], page: 2 }, { text: 'd'.repeat(10), section: ['Two'], page: 3 },
      { text: `${'Long sentence. '.repeat(8)}`.trim(), section: ['Two'], page: 4 },
    ] };
    const chunks = chunksOf(doc, 70);
    expect(chunks.map((c) => [c.section, c.page, c.pageTo])).toEqual([['One', 1, 2], ['One', 2, 2], ['Two', 3, 3], ['Two', 4, 4], ['Two', 4, 4]]);
    expect(chunks[0].context.split('\n').slice(0, 2)).toEqual(['Spec', 'One']);
    expect(chunks.every((c) => c.text.length <= 70)).toBe(true);
  });

  it('fuses ranked lists by reciprocal rank and keeps only citations that name a passage', () => {
    expect(fuse([[row('a'), row('b')].map((r) => ({ row: r, score: 0 })), [row('b'), row('c')].map((r) => ({ row: r, score: 0 }))]).map((f) => f.row.id)).toEqual(['b', 'a', 'c']);
    const hits = [1, 2].map((n) => ({ projectId: 'p', projectName: 'P', path: `f${n}.pdf`, title: '', section: n === 2 ? 'Intro' : '', page: n === 1 ? 3 : null, pageTo: null, text: '', score: 0 }));
    expect([answerLanguage('كم موظفاً غادر؟'), answerLanguage('How many left the CompanyCode field?')]).toEqual(['Arabic', 'English']);
    expect(citationsOf('Yes [2]. Also [1][2] and [7].', hits)).toEqual([
      { n: 1, path: 'f1.pdf', page: 3, section: '', projectId: 'p' },
      { n: 2, path: 'f2.pdf', page: null, section: 'Intro', projectId: 'p' },
    ]);
  });
});

// Synthetic lines with the defects Docling showed on real Arabic PDFs: a line broken at a diacritic with its pieces set
// left to right, a year with its digits reversed, and runs stored backwards (visual order).
describe('documents: Arabic PDF text checked against the text layer', () => {
  const page1 = [
    { label: 'title', text: 'دليل المشروع', prov: [{ page_no: 1 }] },
    { label: 'section_header', level: 1, text: 'لاً؟ أُنجز فعلا ما الذي', prov: [{ page_no: 1 }] },
    { label: 'text', text: 'ّع والمراجعة قاعدة معرفة قابلة للتتب', prov: [{ page_no: 1 }] },
    { label: 'text', text: 'تاريخ التحقق 30 أكتوبر 6202', prov: [{ page_no: 1 }] },
    { label: 'page_footer', text: 'صفحة 1', prov: [{ page_no: 1 }] },
    { label: 'section_header', level: 1, text: 'الخلاصة', prov: [{ page_no: 2 }] },
    { label: 'text', text: 'النتيجة واضحة ومقبولة', prov: [{ page_no: 2 }] },
  ];
  const doc = {
    body: { children: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ $ref: `#/texts/${i}` })).concat([{ $ref: '#/tables/0' }]) },
    texts: page1,
    tables: [{ label: 'table', prov: [{ page_no: 2 }], data: { grid: [[{ text: 'البند' }, { text: 'الحالة' }], [{ text: 'المراجعة' }, { text: 'منجزة' }]] } }],
  };
  const layer = {
    minAgreement: 0.5,
    pages: pagesOf('‫دليل المشروع‬\nما الذي أُنجز فعلاً؟\nقاعدة معرفة قابلة للتتبّع والمراجعة\nتاريخ التحقق‪ 30‬أكتوبر‪ 2026‬\nصفحة 1\n\fالخلاصة\nالنتيجة واضحة ومقبولة\nالبند الحالة\nالمراجعة منجزة\n\f'),
  };

  it('reads a page from the layer only where Docling broke it, keeping its headings and page, and drops page furniture', () => {
    const parsed = fromDocling(doc, 'brief.pdf', layer);
    expect(parsed.title).toBe('دليل المشروع');
    expect(parsed.blocks).toEqual([
      { text: 'قاعدة معرفة قابلة للتتبّع والمراجعة تاريخ التحقق 30 أكتوبر 2026', section: ['ما الذي أُنجز فعلاً؟'], page: 1 },
      { text: 'النتيجة واضحة ومقبولة', section: ['الخلاصة'], page: 2 },
      { text: 'البند | الحالة\nالمراجعة | منجزة', section: ['الخلاصة'], page: 2 },
    ]);
  });

  it('keeps Docling where it is right, where the layer is worse, and where there is no Arabic', () => {
    const right = { body: { children: [{ $ref: '#/texts/0' }] }, texts: [{ label: 'text', text: 'النتيجة واضحة ومقبولة 2026', prov: [{ page_no: 1 }] }] };
    expect(fromDocling(right, 'r.pdf', { minAgreement: 0.5, pages: ['النتيجة واضحة ومقبولة 2026'] })).toEqual(fromDocling(right, 'r.pdf'));
    expect(checkPage('النتيجة واضحة ومقبولة', 'ةلوبقمو ةحضاو ةجيتنلا', 0.5).replace).toBe(false);
    const english = { body: { children: [{ $ref: '#/texts/0' }] }, texts: [{ label: 'text', text: 'Plain English 6202', prov: [{ page_no: 1 }] }] };
    expect(fromDocling(english, 'e.pdf', { minAgreement: 0.5, pages: ['Plain English 2026'] })).toEqual(fromDocling(english, 'e.pdf'));
    expect(checkPage('ّع والمراجعة قاعدة معرفة 6202', 'قاعدة معرفة للتتبّع والمراجعة 2026', 0.5)).toMatchObject({ doclingBroken: 2, layerBroken: 0, replace: true });
  });

  it('turns backwards runs forwards only on evidence, and leaves correct text, short word pairs and numbers alone', () => {
    expect(unreverse('قال: يفكت ةدحاو ةبرجت', vocabulary(['تكفي']))).toBe('قال: تجربة واحدة تكفي');
    expect(unreverse('ةنس 2026 (ةلحرملا)', vocabulary(['المرحلة']))).toBe('سنة 2026 (المرحلة)');
    expect(unreverse('روهمجلا يرى', vocabulary(['الجمهور']))).toBe('الجمهور يرى');
    for (const right of ['لك كل تجربة واحدة', 'قال إلا قليلا', 'الجمهور يرى المرحلة']) expect(unreverse(right, vocabulary(['كل كل كل', 'ةبرجت ةبرجت', 'روهمجلا']))).toBe(right);
  });

  it('reads direction marks as spaces and Arabic presentation forms as letters', () => {
    expect(plain('‫أكتوبر‬‪2026‬')).toBe(' أكتوبر 2026 ');
    expect(plain('ﻻ تتضمن')).toBe('لا تتضمن');
  });
});
