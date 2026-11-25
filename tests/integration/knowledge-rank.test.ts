import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { KnowledgeIndexState, KnowledgeSearchResponse, Project } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { searchApi } from '../support/knowledge.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };

async function project(env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], temp('krank'));
  const made = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Ranking' } })).body.project;
  const call = searchApi(app);
  const write = (rel: string, text: string) => { const file = path.join(made.path, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const search = async (q: string) => { await call<KnowledgeIndexState>(`/api/projects/${made.id}/knowledge/reindex`, 'POST'); return (await call<KnowledgeSearchResponse>(`/api/projects/${made.id}/knowledge/search?q=${encodeURIComponent(q)}`)).body.hits; };
  return { write, search };
}

const filler = (n: number, word: string) => Array.from({ length: n }, (_, i) => `Section ${i} of the handbook describes the ${word} of topic ${i} in the usual detail for readers.`).join('\n\n');

// A long handbook that holds every word of the question somewhere, and a short file that is about four of them.
function handbookAndSource(write: (rel: string, text: string) => void): string {
  write('handbook.md', `${filler(120, 'process')}\n\nInvoices get rounded.\n\n${filler(120, 'policy')}\n\nThe ledger is kept.\n\n${filler(120, 'review')}\n\nTotals get checked for customers.`);
  write('src/rounding.ts', '// Rounded totals of the invoices in the ledger.\nexport const rounding = (amounts: number[]) => amounts.map(Math.round);\n');
  for (let i = 0; i < 12; i++) write(`notes/day-${i}.md`, filler(3, `meeting ${i}`));
  return 'the invoices in the ledger have totals that are rounded for customers';
}

describe('how search orders files', () => {
  it('puts a small file about the question above a large file that mentions everything', async () => {
    const { write, search } = await project();
    expect((await search(handbookAndSource(write)))[0].path).toBe('src/rounding.ts');
  });

  it('lets the large file win again when the size exponent is 0', async () => {
    const { write, search } = await project({ ACC_KNOWLEDGE_SIZE_EXPONENT: '0' });
    expect((await search(handbookAndSource(write)))[0].path).toBe('handbook.md');
  });

  it('weighs a rare word above the common words of the question, and calls a file that holds only those a weaker lead', async () => {
    const { write, search } = await project();
    for (let i = 0; i < 20; i++) write(`notes/day-${i}.md`, 'This is the note of the day and it is about the work that was done in the office.\n');
    write('vendor.md', 'Tailscale.\n');
    const hits = await search('the note about tailscale and the work in the office');
    expect(hits[0]).toMatchObject({ path: 'vendor.md', partial: false });
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.slice(1).every((h) => h.partial)).toBe(true);
    const absent = await search('the note about kubernetes and the work in the office');
    expect(absent.length).toBeGreaterThan(0);
    expect(absent.every((h) => h.partial)).toBe(true);
  });
});
