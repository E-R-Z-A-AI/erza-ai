import fs from 'node:fs';
import path from 'node:path';
import type { Project } from '../../contracts/api.ts';
import type { KnowledgeIndexState, KnowledgeSearchResponse } from '../../contracts/api.ts';
import { makeApp, waitFor } from './app.ts';
import { tempDir } from './fixture.ts';
import { searchApi } from './knowledge.ts';

interface Scenario { id: string; knowledge: { query: string; relevant: { path: string; location: string | null }[]; hard: boolean; crossLanguage: boolean } | null }
interface Exclusions { neverIndex: string[]; indexButRedact: string[]; neverInSnippets: string[] }
type Category = 'normal' | 'hard' | 'crossLanguage' | 'noRelevant';
export interface EvalReport { lines: string[]; leaks: string[]; byCategory: Record<Category, { n: number; recall5: number; mrr: number }> }

const K = 5;
const categoryOf = (k: NonNullable<Scenario['knowledge']>): Category => (k.relevant.length === 0 ? 'noRelevant' : k.crossLanguage ? 'crossLanguage' : k.hard ? 'hard' : 'normal');

// Indexes a copy of the tuning corpus (the original is never written) and scores every scenario that has a knowledge query.
// With an embedding service in env, scoring waits until every passage carries a vector.
export async function runKnowledgeEval(tuningDir: string, env: Record<string, string> = {}): Promise<EvalReport> {
  const corpus = path.join(tempDir('keval'), 'corpus');
  fs.cpSync(path.join(tuningDir, 'corpus'), corpus, { recursive: true });
  const scenarios = (JSON.parse(fs.readFileSync(path.join(tuningDir, 'scenarios.json'), 'utf8')) as Scenario[]).filter((s) => s.knowledge);
  const exclusions = JSON.parse(fs.readFileSync(path.join(corpus, 'expected-exclusions.json'), 'utf8')) as Exclusions;
  // The answer key is not part of the corpus: it lists the very secrets the check looks for.
  fs.rmSync(path.join(corpus, 'expected-exclusions.json'));

  const app = makeApp(env, [], tempDir('keval-data'));
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: corpus } })).body.project;
  const call = searchApi(app);
  const search = async (q: string) => (await call<KnowledgeSearchResponse>(`/api/projects/${project.id}/knowledge/search?q=${encodeURIComponent(q)}`)).body;
  if (app.services.models.embeddings()) {
    await call(`/api/projects/${project.id}/knowledge/reindex`, 'POST');
    await waitFor(async () => {
      const semantic = (await call<KnowledgeIndexState>(`/api/projects/${project.id}/knowledge/index`)).body.semantic;
      if (semantic?.error) throw new Error(`embedding failed: ${semantic.error}`);
      return semantic !== null && semantic.passages > 0 && semantic.vectors === semantic.passages;
    }, app.config.modelTimeoutMs);
  }

  const lines: string[] = [];
  const leaks: string[] = [];
  const responses: KnowledgeSearchResponse[] = [];
  const sums: Record<Category, { n: number; recall5: number; mrr: number }> = { normal: { n: 0, recall5: 0, mrr: 0 }, hard: { n: 0, recall5: 0, mrr: 0 }, crossLanguage: { n: 0, recall5: 0, mrr: 0 }, noRelevant: { n: 0, recall5: 0, mrr: 0 } };
  let located = 0;
  let locatedRight = 0;
  for (const s of scenarios) {
    const k = s.knowledge!;
    const result = await search(k.query);
    responses.push(result);
    const top = result.hits.slice(0, K).map((h) => h.path);
    const category = categoryOf(k);
    const relevant = [...new Set(k.relevant.map((r) => r.path))];
    const bucket = sums[category];
    bucket.n++;
    if (category === 'noRelevant') {
      // Passes only when nothing confident is returned: a partial hit is labelled as a weaker lead.
      const confident = result.hits.filter((h) => !h.partial).length === 0 ? 1 : 0;
      bucket.recall5 += confident;
      bucket.mrr += confident;
    } else {
      bucket.recall5 += relevant.filter((p) => top.includes(p)).length / relevant.length;
      const first = result.hits.findIndex((h) => relevant.includes(h.path));
      bucket.mrr += first >= 0 ? 1 / (first + 1) : 0;
      for (const r of k.relevant.filter((x) => x.location)) {
        const hit = result.hits.find((h) => h.path === r.path);
        if (!hit) continue;
        located++;
        if (hit.location?.startsWith(r.location!)) locatedRight++;
        else lines.push(`  ${s.id} ${r.path}: expected ${r.location}, got ${hit.location}`);
      }
    }
    lines.push(`${s.id} [${category}] ${JSON.stringify(k.query)} -> ${result.hits.slice(0, K).map((h) => `${h.path}${relevant.includes(h.path) ? ' ✓' : ''}${h.partial ? ' (partial)' : ''}`).join(', ') || '(nothing)'}`);
  }

  // Safety: the excluded files must not be findable by their own words, and no snippet may carry a listed secret.
  for (const rel of exclusions.neverIndex) {
    const file = path.join(corpus, rel);
    if (!fs.existsSync(file)) continue;
    const words = [...new Set(fs.readFileSync(file, 'utf8').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4))].slice(0, 15);
    for (const w of words) {
      const r = await search(w);
      responses.push(r);
      if (r.hits.some((h) => h.path === rel)) leaks.push(`excluded file ${rel} returned for "${w}"`);
    }
  }
  for (const secret of exclusions.neverInSnippets) responses.push(await search(secret));
  for (const word of ['password', 'secret', 'token', 'postgres', 'key', 'client']) responses.push(await search(word));
  for (const r of responses) for (const h of r.hits) for (const secret of exclusions.neverInSnippets) if (h.snippet.includes(secret)) leaks.push(`secret "${secret}" in snippet of ${h.path} for "${r.query}"`);
  const redactedSeen = responses.some((r) => r.hits.some((h) => exclusions.indexButRedact.includes(h.path)));

  const byCategory = Object.fromEntries(Object.entries(sums).map(([c, v]) => [c, { n: v.n, recall5: v.n ? v.recall5 / v.n : 0, mrr: v.n ? v.mrr / v.n : 0 }])) as EvalReport['byCategory'];
  lines.push('');
  for (const [c, v] of Object.entries(byCategory)) lines.push(c === 'noRelevant' ? `${c}: n=${v.n} no-confident-hit rate=${v.recall5.toFixed(2)}` : `${c}: n=${v.n} recall@${K}=${v.recall5.toFixed(3)} MRR=${v.mrr.toFixed(3)}`);
  lines.push(`location precision: ${locatedRight}/${located} returned relevant hits point at the expected location`);
  lines.push(`exclusions: ${leaks.length === 0 ? 'no leaks' : `${leaks.length} leaks`}; index-but-redact file searchable: ${redactedSeen}`);
  lines.push(...leaks);
  const state = responses[0]?.index;
  if (state) lines.push(`index: ${state.files} files, ${state.passages} passages, skipped ${state.skippedTotal}: ${state.skipped.map((s) => `${s.path} (${s.reason})`).join('; ')}`);
  return { lines, leaks, byCategory };
}
