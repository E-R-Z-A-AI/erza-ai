import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { KnowledgeIndexState, Project } from '../../contracts/api.ts';
import type { KnowledgeSearchResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { generateCorpus, searchApi } from '../support/knowledge.ts';

// Measurements on this machine, not promises. Targets declared before measuring: warm search under 100 ms and a
// no-change re-check under 500 ms at 5,000 files. Asserted limits are loose and only catch an order-of-magnitude slip.
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };
const measured: string[] = [];
const REPORT = path.join(import.meta.dirname, '..', '..', '.acc-test', 'knowledge-scale.txt');
afterAll(() => { fs.mkdirSync(path.dirname(REPORT), { recursive: true }); fs.writeFileSync(REPORT, `${measured.join('\n')}\n`); });

let peakRss = 0;
let peakHeap = 0;
const sample = () => { const m = process.memoryUsage(); peakRss = Math.max(peakRss, m.rss); peakHeap = Math.max(peakHeap, m.heapUsed); };
async function timed<T>(label: string, run: () => Promise<T>, budgetMs: number): Promise<T> {
  const started = performance.now();
  const value = await run();
  const ms = performance.now() - started;
  sample();
  measured.push(`${label}: ${ms.toFixed(1)} ms`);
  expect(ms, label).toBeLessThan(budgetMs);
  return value;
}
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(0)} MB`;

const QUERIES = [
  'الميزانية', 'budget', 'market', 'السوق', 'التسويق campaign', 'customers survey', 'العملاء الاستبيان', 'quality', 'الجودة التوزيع', 'invoice tax',
  'الفاتورة الضريبة', 'risks decision', 'المخاطر', 'shipping supplier contract', 'الشحن المورد', 'unique123marker', 'unique4999marker', 'code40x', 'sales report quarter', 'التقرير السنوي',
  'unique-docx', 'unique-xlsx', 'unique-pptx', 'training staff', 'التدريب الموظفين', 'project management', 'إدارة المشروع', 'prices competitors', 'الأسعار المنافسين', 'goals results',
  'الأهداف النتائج', 'meeting', 'الاجتماع القرار', 'product launch', 'المنتج', 'year', 'السنة الربع', 'distribution', 'campaign budget الحملة', 'plan',
  'الخطة', 'nonexistentword', 'كلمةغيرموجودة', 'Q3', 'ab', 'marketing plan report', 'المبيعات', 'survey results customers', 'العقد', 'tax',
];

describe('scale: knowledge search over 5,000 generated files', () => {
  it('cold index, no-change re-check, one-file update and warm search', async () => {
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '600000' }, [], temp('kscale-data'));
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Scale corpus' } })).body.project;
    const started = performance.now();
    generateCorpus(project.path, 5_000, 2_000);
    measured.push(`generate 5,000 x ~2 KB files + 3 office files: ${(performance.now() - started).toFixed(0)} ms`);
    const call = searchApi(app);
    const reindex = () => call<KnowledgeIndexState>(`/api/projects/${project.id}/knowledge/reindex`, 'POST');
    const search = (q: string) => call<KnowledgeSearchResponse>(`/api/projects/${project.id}/knowledge/search?q=${encodeURIComponent(q)}`);
    sample();

    const cold = await timed('5,000 files · cold index', reindex, 180_000);
    expect(cold.body).toMatchObject({ files: 5_003, added: 5_003, skippedTotal: 0, truncated: false });
    measured.push(`5,000 files · index: ${cold.body.passages} passages, database ${mb(fs.statSync(path.join(app.config.dataDir, 'knowledge', `${project.id}.sqlite`)).size)}`);

    const again = await timed('5,000 files · no-change re-check (fresh walk + diff)', reindex, 5_000);
    expect(again.body).toMatchObject({ added: 0, updated: 0, removed: 0 });

    fs.appendFileSync(path.join(project.path, 'folder-7', 'note-7.md'), 'freshly added zanzibarword\n');
    const one = await timed('5,000 files · one file changed, re-check + re-index', reindex, 5_000);
    expect(one.body).toMatchObject({ added: 0, updated: 1, removed: 0 });

    await search('warmup');
    const times: number[] = [];
    for (const q of QUERIES) {
      const t = performance.now();
      const r = await search(q);
      times.push(performance.now() - t);
      expect(r.status, q).toBe(200);
    }
    sample();
    times.sort((a, b) => a - b);
    const pct = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
    measured.push(`5,000 files · warm search over ${QUERIES.length} queries: p50 ${pct(0.5).toFixed(1)} ms, p95 ${pct(0.95).toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms`);
    expect(pct(0.95)).toBeLessThan(1_000);

    expect((await search('zanzibarword')).body.hits.map((h) => h.path)).toEqual(['folder-7/note-7.md']);
    expect((await search('unique123marker')).body.hits[0].path).toBe('folder-23/note-123.md');
    expect((await search('unique-xlsx')).body.hits[0]).toMatchObject({ path: 'budget.xlsx', location: 'sheet Budget, row 2' });
    measured.push(`5,000 files · peak RSS ${mb(peakRss)}, peak heap ${mb(peakHeap)} (whole test process)`);
  });
});
