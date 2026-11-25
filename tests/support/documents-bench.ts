// The documents benchmark: which search finds the passage that answers a question about the owner's own documents.
// node tests/support/documents-bench.ts [--set <questions.json>] [--corpus <folder>] [--k 10] [--out <file.json>] [--arms a,b] [--answers]
// --answers: also has the configured chat model (ACC_MODEL_CHAT_*) answer each question, and counts answers that cite a
// passage, cite the right document, and are in the question's language.
// The set and the corpus live in ERZA's data folder (evaluations/), never in this repository: they quote private
// documents. Only aggregate numbers are printed. Not part of vitest. Indexes into temp folders; reads the corpus only.
// Set: { "questions": [{ "id", "lang": "ar"|"en", "q", "file", "also"?: string[], "pages"?: number[], "answer" }] }, files relative
// to the corpus; also: other documents that hold the same answer word for word, which count as right too.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import '../../server/src/load-env.ts';
import { answerLanguage } from '../../server/src/features/documents/service.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { createArms } from './documents-arms.ts';

interface Question { id: string; lang: string; q: string; file: string; also?: string[]; pages?: number[]; answer: string }
interface Row { arm: string; id: string; lang: string; files: string[]; pageRank: number | null; ms: number }

const { values } = parseArgs({ options: { set: { type: 'string' }, corpus: { type: 'string' }, k: { type: 'string', default: '10' }, out: { type: 'string' }, arms: { type: 'string' }, answers: { type: 'boolean', default: false } } });
const live = loadConfig(process.env);
const setFile = values.set ?? path.join(live.dataDir, 'evaluations', 'documents.json');
const corpus = values.corpus ?? path.join(live.dataDir, 'evaluations', 'documents-corpus');
const K = Number(values.k);
const questions = (JSON.parse(fs.readFileSync(setFile, 'utf8')) as { questions: Question[] }).questions;
const project = { id: 'documents-bench', name: 'documents bench', path: corpus, kind: 'general' as const };
const same = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
const right = (q: Question, file: string) => [q.file, ...(q.also ?? [])].some((f) => same(f, file));

const { arms: ARMS, docIndex, docModels } = createArms(live, project, K, values.arms);

const t0 = performance.now();
const state = await docIndex.index(project);
console.log(`documents index: ${state.files} files, ${state.chunks} chunks, ${state.skipped.length} skipped, ${Math.round((performance.now() - t0) / 1000)} s`);
for (const s of state.skipped) console.log(`  skipped ${s.path}: ${s.reason}`);

const rows: Row[] = [];
for (const arm of ARMS) {
  const t = performance.now();
  await arm.prepare();
  console.log(`${arm.name}: prepared in ${Math.round((performance.now() - t) / 1000)} s`);
  for (const q of questions) {
    const started = performance.now();
    const found = await arm.ask(q.q);
    const files = [...new Set(found.map((f) => f.path))];
    const at = found.findIndex((f) => right(q, f.path) &&(!q.pages?.length || (f.page !== null && q.pages.includes(f.page))));
    rows.push({ arm: arm.name, id: q.id, lang: q.lang, files, pageRank: at < 0 ? null : at + 1, ms: performance.now() - started });
  }
}

const score = (list: Row[], file: (r: Row) => number | null) => {
  const ranks = list.map(file);
  const hit = (k: number) => ranks.filter((r) => r !== null && r <= k).length / list.length;
  return { n: list.length, at1: hit(1), at3: hit(3), at5: hit(5), at10: hit(10), mrr: ranks.reduce<number>((s, r) => s + (r === null || r > K ? 0 : 1 / r), 0) / list.length };
};
const fileRank = (r: Row) => { const q = questions.find((x) => x.id === r.id)!; const i = r.files.findIndex((f) => right(q, f)); return i < 0 ? null : i + 1; };
const pct = (x: number) => `${(100 * x).toFixed(0)}%`.padStart(5);
const report: Record<string, unknown>[] = [];
console.log(`\n${questions.length} questions (${questions.filter((q) => q.lang === 'ar').length} Arabic, ${questions.filter((q) => q.lang === 'en').length} English); recall@k = the right document in the first k distinct documents; page = the right page among the first k chunks (questions with a page).`);
console.log(`${'arm'.padEnd(54)} ${'lang'.padEnd(4)} @1    @3    @5    @10   MRR   | page@1 page@5 | median ms`);
for (const arm of ARMS) {
  for (const lang of ['all', 'ar', 'en']) {
    const list = rows.filter((r) => r.arm === arm.name && (lang === 'all' || r.lang === lang));
    if (!list.length) continue;
    const f = score(list, fileRank);
    const paged = list.filter((r) => questions.find((q) => q.id === r.id)!.pages?.length);
    const p = paged.length ? score(paged, (r) => r.pageRank) : null;
    const ms = [...list.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    console.log(`${arm.name.padEnd(54)} ${lang.padEnd(4)} ${pct(f.at1)} ${pct(f.at3)} ${pct(f.at5)} ${pct(f.at10)} ${f.mrr.toFixed(2).padStart(5)} | ${p ? pct(p.at1) : '  n/a'}  ${p ? pct(p.at5) : '  n/a'}  | ${Math.round(ms)}`);
    report.push({ arm: arm.name, lang, ...f, page: p, medianMs: ms });
  }
}
// Per question: ids and ranks only, so two arms can be compared question by question without quoting a document.
const perQuestion = rows.map((r) => ({ arm: r.arm, id: r.id, lang: r.lang, fileRank: fileRank(r), pageRank: questions.find((q) => q.id === r.id)!.pages?.length ? r.pageRank : undefined }));
if (values.out) fs.writeFileSync(values.out, JSON.stringify({ at: new Date().toISOString(), questions: questions.length, report, perQuestion }, null, 2));

if (values.answers) {
  let cited = 0;
  let rightDoc = 0;
  let language = 0;
  const ms: number[] = [];
  for (const q of questions) {
    const t = performance.now();
    const a = await docIndex.answer([project], q.q);
    ms.push(performance.now() - t);
    if (a.citations.length) cited++;
    if (a.citations.some((c) => right(q, c.path))) rightDoc++;
    const arabic = /\p{Script=Arabic}/u.test(a.answer);
    if (a.answer && (answerLanguage(q.q) === 'Arabic' ? arabic : !arabic && !/\p{Script=Han}/u.test(a.answer))) language++;
  }
  ms.sort((x, y) => x - y);
  console.log(`
answers by ${docModels.chat()?.id ?? 'no chat model'}: ${cited}/${questions.length} cite a passage, ${rightDoc}/${questions.length} cite the right document, ${language}/${questions.length} in the question's language; median ${Math.round(ms[Math.floor(ms.length / 2)])} ms`);
}
