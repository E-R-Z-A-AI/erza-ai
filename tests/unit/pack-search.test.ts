import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildKnowledgePack } from '../../server/src/features/export/knowledge-pack/build.ts';
import { loadPack } from '../../server/src/features/workflows/standalone/knowledge/pack.ts';
import { normalise, tokenize } from '../../server/src/features/workflows/standalone/knowledge/tokens.ts';
import { tempDir } from '../support/fixture.ts';

const LIMITS = { maxDocuments: 10, maxChunks: 100, maxBytes: 100_000, maxChars: 1_200, ngram: 3, k1: 1.2, b: 0.75, minScore: 0.05 };
const docs = [
  { id: 'p:refund.md', path: 'refund.md', title: 'refund.md', chunks: [{ section: 'Refunds', page: 1, text: 'Refunds are possible within thirty days. Error code E-4021 means the payment was declined.' }] },
  { id: 'p:ship.md', path: 'ship.md', title: 'ship.md', chunks: [{ section: 'Shipping', page: null, text: 'Standard shipping takes three business days to most countries.' }] },
  { id: 'p:ar.md', path: 'ar.md', title: 'ar.md', chunks: [{ section: 'الشحن', page: null, text: 'يُستغرَق الشحن العادي ثلاثة أيام عمل إلى معظم الدول، والـمنتج «Zephyr Pro» متوفر.' }] },
];

const built = () => buildKnowledgePack(docs, LIMITS, new Date('2026-11-21T00:00:00Z'));
const docOf = (b: ReturnType<typeof built>, query: string, limit = 3) => b.loaded.search(query, limit).map((h) => h.chunk.title);

describe('the pack tokeniser', () => {
  it('lower-cases, folds width, and cuts words into n-grams', () => {
    expect(tokenize('Ｒefund Now', 3)).toEqual(['ref', 'efu', 'fun', 'und', 'now']);
    expect(tokenize('to be', 3)).toEqual(['to', 'be']);
  });

  it('removes Arabic diacritics and tatweel and folds alef and ya forms', () => {
    expect(normalise('يُستغرَق')).toBe('يستغرق');
    expect(normalise('الـشحن')).toBe('الشحن');
    expect(normalise('أحمد إلى آمن')).toBe('احمد الي امن');
  });
});

describe('pack search', () => {
  it('AC-14: an Arabic question with and without diacritics finds the Arabic passage; a mixed question finds both', () => {
    const b = built();
    expect(docOf(b, 'كم يستغرق الشحن العادي؟')[0]).toBe('ar.md');
    expect(docOf(b, 'كَم يُستَغرِق الشَّحن العاديّ')[0]).toBe('ar.md');
    const mixed = docOf(b, 'الشحن Zephyr Pro and standard shipping days', 2);
    expect(mixed).toEqual(expect.arrayContaining(['ar.md', 'ship.md']));
  });

  it('finds an exact term such as an error code', () => {
    expect(docOf(built(), 'what is E-4021?')[0]).toBe('refund.md');
  });

  it('AC-13: the ranked chunk ids are the same from the check in ERZA and from the runner that loads the pack files', () => {
    const b = built();
    const dir = tempDir('pack');
    fs.mkdirSync(path.join(dir, 'knowledge'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'knowledge', 'pack.json'), JSON.stringify(b.pack));
    fs.writeFileSync(path.join(dir, 'knowledge', 'chunks.jsonl'), b.chunksJsonl);
    const loaded = loadPack(dir)!;
    for (const q of ['refund window', 'كم يستغرق الشحن؟', 'shipping Zephyr', 'error code E-4021']) {
      expect(loaded.search(q, 3).map((h) => [h.chunk.id, h.score])).toEqual(b.loaded.search(q, 3).map((h) => [h.chunk.id, h.score]));
    }
  });

  it('refuses a pack whose chunks no longer match its hash', () => {
    const b = built();
    const dir = tempDir('pack-bad');
    fs.mkdirSync(path.join(dir, 'knowledge'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'knowledge', 'pack.json'), JSON.stringify(b.pack));
    fs.writeFileSync(path.join(dir, 'knowledge', 'chunks.jsonl'), `${b.chunksJsonl} `);
    expect(() => loadPack(dir)).toThrow(/does not match the hash/);
  });

  it('scores run from 0 to 1 and an unrelated question scores nothing above the pack minimum', () => {
    const b = built();
    const top = b.loaded.search('refunds within thirty days', 1)[0]!;
    expect(top.score).toBeGreaterThan(0.3);
    expect(top.score).toBeLessThanOrEqual(1);
    expect(b.loaded.search('qqqq wwww', 3).filter((h) => h.score >= b.pack.minScore)).toEqual([]);
  });

  it('keeps only the picked documents, breaks template braces, and reports secrets and personal data', () => {
    const b = buildKnowledgePack([{ ...docs[0]!, chunks: [{ section: '', page: null, text: 'Write {{secret.KEY}} and mail jane.doe@example.com. Token sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV0123456789.' }] }], LIMITS, new Date());
    expect(b.chunksJsonl).not.toContain('{{');
    expect(b.scan).toEqual({ secrets: ['refund.md'], personal: ['refund.md'] });
    expect(() => buildKnowledgePack([], LIMITS, new Date())).toThrow(/at least one document/);
    expect(() => buildKnowledgePack(docs, { ...LIMITS, maxChunks: 2 }, new Date())).toThrow(/at most 2 passages/);
  });
});
