import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { KnowledgeSearch, type SearchModels } from '../../server/src/features/knowledge/search/service.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { FakeEmbeddings } from '../support/model-fakes.ts';

const FILES = 1_500;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

it('a two-letter question costs about what a longer one does, and still finds the whole word', async () => {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '600000' }, [], tempDir('kshort-data'));
  const root = tempDir('kshort-root');
  const prose = 'we maintain the email list and said again that the available budget remains certain; ';
  for (let i = 0; i < FILES; i++) {
    const file = path.join(root, `d${i % 30}`, `n${i}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `# Note ${i}\n\n${prose.repeat(20)}\n${i % 500 === 0 ? 'Our AI assistant drafts replies.' : ''}\n`);
  }
  const embeddings = new FakeEmbeddings();
  const models = { embeddings: () => embeddings, ocr: () => null, transcriber: () => null } as unknown as SearchModels;
  const search = new KnowledgeSearch(app.config, app.services.artifacts, models);
  const project = { id: 'p1', path: root };
  await search.reindex(project);
  await search.idle(project.id);

  const time = async (q: string) => { const t = performance.now(); const r = await search.search(project, q, 20, []); return { ms: performance.now() - t, r }; };
  await time('warmup');
  const short: number[] = [];
  const long: number[] = [];
  for (let i = 0; i < 5; i++) { short.push((await time(`ai`)).ms); long.push((await time(`budget${i}`)).ms); }

  const { r } = await time('ai');
  expect(r.hits.length).toBeGreaterThan(0);
  expect(r.hits.every((h) => /\bAI\b/.test(h.snippet))).toBe(true);
  expect(embeddings.calls.some((c) => c.purpose === 'query' && c.texts[0] === 'ai')).toBe(false);
  expect(median(short)).toBeLessThan(median(long) * 4 + 50);
}, 120_000);
