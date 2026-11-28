import fs from 'node:fs';
import path from 'node:path';
import type { HarnessDecision, HarnessDoc, HarnessLesson, HarnessShelf, HarnessSpec, HarnessStream, HarnessWorkspace, TaskDetail } from '../../../../contracts/api.ts';
import { listField, splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { builtState, coverage, criteriaOf, dependencyLinks, dependsOn } from './traceability.ts';
import { redactSecrets } from '../../shared/redact.ts';

// Display-only, like the other readers: each record shows what its file and its folder README say, in the kit's own
// shapes (.agents/*/README.md and _TEMPLATE.md), and nothing is inferred beyond an explicit path mention.

export const SHELVES = ['briefs', 'proposals', 'evaluations', 'map', 'modules', 'archive'] as const;
const NOT_RECORDS = new Set(['readme.md', 'spec-index.md']);
// The PRDs specs are written from, kept word for word: input, not specs.
const SPEC_SOURCES = '.agents/specs/sources/';

interface Read { rel: string; base: string; text: string; modified: string | null }
interface Folder { files: Read[]; truncated: boolean }

function readFolder(root: string, folder: string, limitChars: number, maxFiles: number): Folder {
  const dir = path.join(root, '.agents', folder);
  if (!fs.existsSync(dir)) return { files: [], truncated: false };
  const found: string[] = [];
  let truncated = false;
  const walk = (at: string) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink() || /^_.*TEMPLATE/i.test(entry.name)) continue;
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.md$/i.test(entry.name) && !NOT_RECORDS.has(entry.name.toLowerCase())) {
        if (found.length >= maxFiles) { truncated = true; return; }
        found.push(full);
      }
    }
  };
  walk(dir);
  const files = found.flatMap((full) => {
    const raw = readText(root, full, limitChars);
    if (raw === null) return [];
    const text = redactSecrets(raw.replace(/<!--[\s\S]*?(-->|$)/g, '')).text;
    return [{ rel: path.relative(root, full).split(path.sep).join('/'), base: path.basename(full), text, modified: fs.statSync(full).mtime.toISOString() }];
  });
  return { files, truncated };
}

const cell = (s: string) => s.trim().replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`/g, '').trim();

// Every row of every Markdown table in the text, keyed by that table's header cells.
export function tableRows(text: string): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) continue;
    const split = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell);
    const header = split(lines[i]);
    for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
      const values = split(lines[i]);
      rows.push(Object.fromEntries(header.map((h, n) => [h, values[n] ?? ''])));
    }
  }
  return rows;
}

const sameNumber = (a: string, b: string) => /^\d+$/.test(a) && /^\d+$/.test(b) && Number(a) === Number(b);

function rowFor(rows: Record<string, string>[], base: string, number?: string): Record<string, string> | null {
  return rows.find((r) => Object.values(r).some((v) => v === base || v.endsWith(`/${base}`)))
    ?? (number ? rows.find((r) => sameNumber(r['#'] ?? '', number)) : undefined) ?? null;
}

const titleOf = (text: string, fallback: string) => /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? fallback;
const headingsOf = (text: string) => [...text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim());
const doc = (f: Read): HarnessDoc => ({ path: f.rel, title: titleOf(f.text, f.base), modified: f.modified, headings: headingsOf(f.text) });

// The bold "**Decided:** … · **Status:** … · **Spec:** …" line of a decision record.
export function factsOf(text: string): Record<string, string> {
  const line = text.split(/\r?\n/).find((l) => /\*\*[^*]+:\*\*/.test(l));
  if (!line) return {};
  return Object.fromEntries([...line.matchAll(/\*\*([^*:]+):\*\*\s*([^·]*)/g)].map((m) => [m[1].trim(), m[2].trim()]));
}

// A spec written with its own "**Status:** …" line, for when the README row carries none.
export const ownStatusOf = (text: string): string | null => /\*\*Status:\*\*[ \t]*([^·\r\n]*)/i.exec(text)?.[1].trim().replace(/\*\*/g, '') || null;

function standingOf(text: string): string | null {
  const quote = /^>\s?.*(?:\r?\n>\s?.*)*/m.exec(text)?.[0];
  return quote ? quote.split(/\r?\n/).map((l) => l.replace(/^>\s?/, '')).join(' ').replace(/\*\*/g, '').trim() || null : null;
}

function firstParagraph(text: string): string {
  const body = text.split(/^##\s+.+$/m)[1] ?? text.replace(/^#\s+.+$/m, '');
  return body.trim().split(/\r?\n\s*\r?\n/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
}

// A task names a record when its reads_first, needs or contract text carries the record's folder/file path.
function mentions(task: TaskDetail, folder: string, base: string): boolean {
  const needle = `${folder}/${base}`;
  return [...task.readsFirst, ...task.needs, ...task.sections.map((s) => s.text)].some((s) => s.includes(needle));
}

function readStreams(root: string, limitChars: number, maxFiles: number, staleById: Map<string, boolean>): { streams: HarnessStream[]; truncated: boolean } {
  const { files, truncated } = readFolder(root, 'handoff', limitChars, maxFiles);
  const streams = files.map((f) => {
    const { fields, body } = splitFrontmatter(f.text);
    const id = f.base.replace(/\.md$/i, '');
    return { id, path: f.rel, fields, paths: listField(fields.paths), body: body.trim(), stale: staleById.get(id) ?? null };
  });
  return { streams: streams.sort((a, b) => (b.fields.updated ?? '').localeCompare(a.fields.updated ?? '')), truncated };
}

export function readWorkspace(root: string, tasks: TaskDetail[], staleById: Map<string, boolean>, limitChars: number, maxFiles: number): HarnessWorkspace {
  const truncated: string[] = [];
  const folder = (name: string) => { const f = readFolder(root, name, limitChars, maxFiles); if (f.truncated) truncated.push(name); return f.files; };
  const readme = (name: string) => tableRows(readText(root, path.join(root, '.agents', name, 'README.md'), limitChars) ?? '');

  const specRows = readme('specs');
  const indexRows = tableRows(readText(root, path.join(root, '.agents', 'specs', 'SPEC-INDEX.md'), limitChars) ?? '');
  const decisionRows = readme('decisions');
  const learnRows = readme('learn');

  const specFiles = folder('specs').filter((f) => !f.rel.startsWith(SPEC_SOURCES));
  const decisions: HarnessDecision[] = folder('decisions').map((f) => {
    const facts = factsOf(f.text);
    const numbers = (facts.Spec ?? '').match(/\d+/g) ?? [];
    return {
      ...doc(f), facts, standing: standingOf(f.text), listed: rowFor(decisionRows, f.base),
      specs: specFiles.filter((s) => numbers.some((n) => sameNumber(n, /^(\d+)/.exec(s.base)?.[1] ?? ''))).map((s) => s.rel),
      tasks: tasks.filter((t) => mentions(t, 'decisions', f.base)).map((t) => t.key),
    };
  }).sort((a, b) => (b.facts.Decided ?? '').localeCompare(a.facts.Decided ?? ''));

  const texts = specFiles.map((f) => ({ rel: f.rel, base: f.base, text: f.text }));
  const drafted = specFiles.map((f) => {
    const number = /^(\d+)/.exec(f.base)?.[1] ?? '';
    const base = doc(f);
    const readers = tasks.filter((t) => mentions(t, 'specs', f.base)).map((t) => t.key);
    const criteria = coverage(f.base, criteriaOf(f.text), tasks);
    return {
      ...base, title: number ? base.title.replace(new RegExp(`^0*${Number(number)}\\s*[—–-]\\s*`), '') : base.title, number,
      ownStatus: ownStatusOf(f.text), listed: rowFor(specRows, f.base, number), indexed: rowFor(indexRows, f.base, number),
      tasks: readers,
      decisions: decisions.filter((d) => d.specs.includes(f.rel)).map((d) => d.path),
      dependsOn: dependsOn(f.text, texts), criteria, built: builtState(criteria, readers, tasks), drift: [],
    };
  });
  const { dependedBy, cycles } = dependencyLinks(drafted);
  const specs: HarnessSpec[] = drafted.map((s) => ({ ...s, dependedBy: dependedBy.get(s.path) ?? [] }));

  const lessons: HarnessLesson[] = folder('learn').map((f) => ({ ...doc(f), listed: rowFor(learnRows, f.base), summary: firstParagraph(f.text) }));
  const streams = readStreams(root, limitChars, maxFiles, staleById);
  if (streams.truncated) truncated.push('handoff');
  const shelves: HarnessShelf[] = SHELVES.map((name) => ({ folder: name, docs: folder(name).map(doc) }));
  return { specs, decisions, handoffs: streams.streams, lessons, shelves, truncated, cycles };
}
