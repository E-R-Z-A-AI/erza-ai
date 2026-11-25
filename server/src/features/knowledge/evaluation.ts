import fs from 'node:fs';
import path from 'node:path';
import type { EvalEstimate, EvalReportRow } from '../../../../contracts/knowledge.ts';
import { SourceUnavailable, type KnowledgeSource, type SourceHit, type SourceScope } from './sources.ts';

export interface GeneratedCheck { id: string; question: string; expected: string[]; from: string }
export interface CheckResult { checkId: string; sourceId: string; found: boolean | 'inconclusive'; latencyMs: number; tokens: number | null }
export type ReportRow = EvalReportRow;

export interface EvalProject { id: string; name: string; root: string }
export interface EvalSession { id: string; title: string; files: string[] }

// A check is only asked of the sources that could hold its answer, so a miss is the source's and not the question's.
const SOURCES_OF: Record<string, string[]> = { library: ['graph'], heading: ['knowledge-index', 'documents'], session: ['session-search'], decision: ['graph'] };
// The stores that embed the question to search by meaning; the only model calls a run makes.
const EMBEDDING_SOURCES = ['knowledge-index', 'documents'];
const kindOf = (check: GeneratedCheck) => check.from.slice(0, check.from.indexOf(':'));
export const sourcesFor = (check: GeneratedCheck): string[] => SOURCES_OF[kindOf(check)] ?? [];

const IGNORED = new Set(['node_modules', '.git', '.agents', '.claude']);
const MARKDOWN_DEPTH = 4;

function markdownFiles(root: string, depth = 0): string[] {
  if (depth > MARKDOWN_DEPTH) return [];
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => (e.isDirectory() ? (IGNORED.has(e.name) ? [] : markdownFiles(path.join(root, e.name), depth + 1).map((f) => `${e.name}/${f}`)) : /\.md$/i.test(e.name) ? [e.name] : []));
}

function libraryChecks(projects: EvalProject[]): GeneratedCheck[] {
  const users = new Map<string, string[]>();
  for (const p of projects) {
    let manifest: { dependencies?: object; devDependencies?: object } = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(p.root, 'package.json'), 'utf8')); } catch { continue; }
    for (const lib of Object.keys({ ...manifest.devDependencies, ...manifest.dependencies })) users.set(lib, [...(users.get(lib) ?? []), p.name]);
  }
  return [...users].map(([lib, names]) => ({ id: `library:${lib}`, question: `Which projects use ${lib}?`, expected: names, from: `library:${lib}` }));
}

function headingChecks(projects: EvalProject[]): GeneratedCheck[] {
  return projects.flatMap((p) => markdownFiles(p.root).flatMap((rel) => {
    const text = fs.readFileSync(path.join(p.root, rel), 'utf8');
    return [...text.matchAll(/^#{1,2}\s+(.+?)\s*$/gm)].map((m) => m[1]).filter((h) => h.split(/\s+/).length >= 2)
      .map((h) => ({ id: `heading:${p.id}:${rel}#${h}`, question: `What do my notes say about ${h}?`, expected: [rel], from: `heading:${rel}#${h}` }));
  }));
}

const titleOf = (text: string) => /^#\s+(.+?)\s*$/m.exec(text)?.[1] ?? null;
const harnessFiles = (dir: string) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.md') && !n.startsWith('_') && n !== 'README.md').sort(); } catch { return []; } };

// A decision's **Spec:** line names the specs it governs, so the answer is those specs' titles.
function decisionChecks(projects: EvalProject[]): GeneratedCheck[] {
  return projects.flatMap((p) => {
    const agents = path.join(p.root, '.agents');
    const specs = new Map(harnessFiles(path.join(agents, 'specs')).flatMap((f) => {
      const n = /^(\d+)-/.exec(f)?.[1];
      const title = n ? titleOf(fs.readFileSync(path.join(agents, 'specs', f), 'utf8')) : null;
      return n && title ? [[n, title] as const] : [];
    }));
    return harnessFiles(path.join(agents, 'decisions')).flatMap((f) => {
      const text = fs.readFileSync(path.join(agents, 'decisions', f), 'utf8');
      const title = titleOf(text);
      const governed = (/\*\*Spec:\*\*\s*([\d,\s]+)/.exec(text)?.[1] ?? '').split(/[,\s]+/).filter(Boolean).flatMap((n) => specs.get(n.padStart(2, '0')) ?? []);
      return title && governed.length ? [{ id: `decision:${p.id}:${f}`, question: `What does the decision "${title}" govern?`, expected: governed, from: `decision:${p.id}:${f}` }] : [];
    });
  });
}

const sessionChecks = (sessions: EvalSession[]): GeneratedCheck[] => sessions.flatMap((s) => s.files.slice(0, 1).map((file) => ({ id: `session:${s.id}:${file}`, question: `Which conversation touched ${file}?`, expected: [s.title], from: `session:${s.id}` })));

// Questions with known answers, built from what the folders and conversations already hold; the same few kinds, taken in turn, up to max.
export function generateChecks(projects: EvalProject[], sessions: EvalSession[], max: number): GeneratedCheck[] {
  const lists = [libraryChecks(projects), headingChecks(projects), sessionChecks(sessions), decisionChecks(projects)].map((l) => l.sort((a, b) => a.id.localeCompare(b.id)));
  const out: GeneratedCheck[] = [];
  for (let i = 0; out.length < max && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.length < max) out.push(l[i]);
  return out;
}

export interface CostRates { charsPerToken: number; usdPerMillion: number; budgetUsd: number }

export function estimateRun(checks: GeneratedCheck[], sourceIds: string[], { charsPerToken, usdPerMillion, budgetUsd }: CostRates): EvalEstimate {
  let modelCalls = 0;
  let tokens = 0;
  for (const check of checks) {
    const calls = sourcesFor(check).filter((id) => EMBEDDING_SOURCES.includes(id) && sourceIds.includes(id)).length;
    modelCalls += calls;
    tokens += calls * Math.ceil(check.question.length / charsPerToken);
  }
  const usd = (tokens / 1_000_000) * usdPerMillion;
  return { checks: checks.length, modelCalls, tokens, usd, usdPerMillion, budgetUsd, withinBudget: usd <= budgetUsd };
}

export interface RunDeps { sources: KnowledgeSource[]; scope: SourceScope; limit: number; charsPerToken: number; route: (question: string) => string }

const median = (values: number[]): number => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const textOf = (hits: SourceHit[]) => hits.map((h) => `${h.ref}\n${h.title}\n${h.snippet}`).join('\n');

export async function runChecks(checks: GeneratedCheck[], { sources, scope, limit, charsPerToken, route }: RunDeps): Promise<{ results: CheckResult[]; report: ReportRow[] }> {
  const results: CheckResult[] = [];
  const routes = new Map<string, string>();
  for (const check of checks) {
    routes.set(check.id, route(check.question));
    for (const source of sources.filter((s) => sourcesFor(check).includes(s.id))) {
      const started = performance.now();
      let found: CheckResult['found'] = false;
      let tokens: number | null = null;
      try {
        const hits = await source.search(check.question, scope, limit);
        const haystack = textOf(hits).toLowerCase();
        found = check.expected.every((e) => haystack.includes(e.toLowerCase()));
        tokens = Math.ceil(textOf(hits).length / charsPerToken);
      } catch (error) {
        if (error instanceof SourceUnavailable) found = 'inconclusive';
      }
      results.push({ checkId: check.id, sourceId: source.id, found, latencyMs: performance.now() - started, tokens });
    }
  }
  const groups = new Map<string, CheckResult[]>();
  for (const r of results) { const key = `${routes.get(r.checkId)}\0${r.sourceId}`; groups.set(key, [...(groups.get(key) ?? []), r]); }
  const report = [...groups].map(([key, rows]): ReportRow => {
    const [route, sourceId] = key.split('\0');
    const found = rows.filter((r) => r.found === true).length;
    const inconclusive = rows.filter((r) => r.found === 'inconclusive').length;
    const judged = rows.length - inconclusive;
    const tokens = rows.flatMap((r) => (r.tokens === null ? [] : [r.tokens]));
    return { route, sourceId, checks: rows.length, found, missed: judged - found, inconclusive, correctness: judged ? found / judged : null, medianLatencyMs: median(rows.map((r) => r.latencyMs)), medianTokens: tokens.length ? median(tokens) : null };
  }).sort((a, b) => a.route.localeCompare(b.route) || a.sourceId.localeCompare(b.sourceId));
  return { results, report };
}
