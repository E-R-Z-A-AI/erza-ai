import { describe, expect, it } from 'vitest';
import { IndexStore } from '../../server/src/features/knowledge/search/store.ts';
import { VectorStore } from '../../server/src/features/knowledge/search/vectors.ts';
import { tempDir } from '../support/fixture.ts';

describe('search by meaning over stored vectors', () => {
  it('reads in pages with a pause between them and finds the same closest passages as one pass', async () => {
    const store = IndexStore.open(tempDir('vectors'), 'p1');
    try {
      const texts = Array.from({ length: 23 }, (_, i) => `passage ${i}`);
      store.put({ path: 'a.md', bytes: 1, modifiedAt: '2026-11-17T00:00:00Z', type: 'md', skip: null }, texts.map((text) => ({ text, locations: [] })));
      const rows = store.db.prepare('SELECT id, text FROM passage ORDER BY id').all() as { id: number; text: string }[];
      const vectors = new VectorStore(store);
      vectors.put('svc', rows.map((r, i) => ({ id: r.id, text: r.text, vector: Float32Array.from([1, i / 10]), summary: false })));
      let pauses = 0;
      const paged = await vectors.nearest('svc', Float32Array.from([1, 2.2]), 3, -1, 5, async () => { pauses++; });
      const whole = await vectors.nearest('svc', Float32Array.from([1, 2.2]), 3, -1, 1_000, async () => {});
      expect(pauses).toBe(4);
      expect(paged).toEqual(whole);
      expect(paged.map((n) => rows.find((r) => r.id === n.id)?.text)).toEqual(['passage 22', 'passage 21', 'passage 20']);
    } finally { store.close(); }
  });
});
