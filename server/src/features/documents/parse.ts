import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { findOnPath } from '../../shared/executables.ts';
import { runProcess } from '../../shared/process.ts';
import { checkPage, hasArabic, likeness, pagesOf, unreverse, vocabulary } from './textLayer.ts';

// One piece of text in reading order, with the headings above it and the page it is on (null where pages do not exist).
export interface Block { text: string; section: string[]; page: number | null }
export interface ParsedDoc { title: string; blocks: Block[] }

interface DoclingItem { label?: string; text?: string; level?: number; prov?: { page_no?: number }[]; children?: { $ref: string }[]; data?: { grid?: { text?: string }[][] } }
interface DoclingDoc { name?: string; body?: DoclingItem; texts?: DoclingItem[]; groups?: DoclingItem[]; tables?: DoclingItem[] }

// Each pass counts words again after the last one turned some forwards.
const UNREVERSE_PASSES = 4;
const SKIP = new Set(['page_header', 'page_footer', 'footnote']);
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

export interface TextLayer { pages: string[]; minAgreement: number }

// Pages whose Arabic Docling broke and the PDF's own text layer holds intact (see textLayer.ts).
function brokenPages(doc: DoclingDoc, layer: TextLayer | undefined): Set<number> {
  const out = new Set<number>();
  if (!layer) return out;
  const byPage = new Map<number, string[]>();
  for (const item of [...(doc.texts ?? []), ...(doc.tables ?? [])]) {
    const page = item.prov?.[0]?.page_no;
    const text = item.text ?? item.data?.grid?.map((row) => row.map((c) => c.text ?? '').join(' ')).join('\n') ?? '';
    if (page && text) byPage.set(page, [...(byPage.get(page) ?? []), text]);
  }
  for (const [page, texts] of byPage) {
    const own = texts.join('\n');
    if (hasArabic(own) && checkPage(own, layer.pages[page - 1] ?? '', layer.minAgreement).replace) out.add(page);
  }
  return out;
}

// The layer's line a Docling heading stands for: most of the heading's words, in the shortest line that has them.
function lineFor(text: string, lines: string[]): string | null {
  let best: { line: string; score: number } | null = null;
  for (const line of lines) {
    const score = likeness(text, line);
    if (score >= 0.6 && (!best || score > best.score || (score === best.score && line.length < best.line.length))) best = { line, score };
  }
  return best?.line ?? null;
}

// Docling's own JSON: the body's tree walked in reading order, headings kept as the section path, tables as rows.
// With a text layer, a page whose Arabic Docling broke is read from the layer instead, split at its headings.
export function fromDocling(doc: DoclingDoc, fallbackTitle: string, layer?: TextLayer): ParsedDoc {
  const blocks: Block[] = [];
  let title = '';
  let section: string[] = [];
  const broken = brokenPages(doc, layer);
  const fromLayer = new Set<number>();
  const fromPage = (page: number) => {
    fromLayer.add(page);
    const lines = (layer!.pages[page - 1] ?? '').split(/\r?\n/).map(clean);
    const onPage = (doc.texts ?? []).filter((t) => t.prov?.[0]?.page_no === page && t.text);
    const furniture = new Set(onPage.filter((t) => SKIP.has(t.label ?? '')).map((t) => lineFor(t.text!, lines)));
    const heads = new Map(onPage.filter((t) => t.label === 'section_header' || t.label === 'title').map((h) => [lineFor(h.text!, lines), h] as const));
    let para: string[] = [];
    const flush = () => { const t = clean(para.join(' ')); if (t) blocks.push({ text: t, section, page }); para = []; };
    for (const line of lines) {
      const head = line ? heads.get(line) : undefined;
      if (head) {
        flush();
        if (head.label === 'title') { title ||= line; section = []; } else section = [...section.slice(0, Math.max(1, head.level ?? 1) - 1), line];
      } else if (!line) flush();
      else if (!furniture.has(line)) para.push(line);
    }
    flush();
  };
  const resolve = (ref: string): DoclingItem | null => {
    const m = /^#\/(texts|groups|tables)\/(\d+)$/.exec(ref);
    return m ? doc[m[1] as 'texts' | 'groups' | 'tables']?.[Number(m[2])] ?? null : null;
  };
  const visit = (item: DoclingItem | null, depth: number) => {
    if (!item || depth > 64) return;
    const page = item.prov?.[0]?.page_no ?? null;
    const label = item.label ?? '';
    if (page !== null && broken.has(page)) {
      if (!fromLayer.has(page)) fromPage(page);
    } else if (item.data?.grid) {
      const rows = item.data.grid.map((row) => row.map((c) => clean(c.text ?? '')).join(' | ')).filter((r) => r.replace(/[|\s]/g, ''));
      if (rows.length) blocks.push({ text: rows.join('\n'), section, page });
    } else if (label === 'title' && item.text) {
      title ||= clean(item.text);
      section = [];
    } else if (label === 'section_header' && item.text) {
      const level = Math.max(1, item.level ?? 1);
      section = [...section.slice(0, level - 1), clean(item.text)];
    } else if (item.text && !SKIP.has(label) && clean(item.text)) {
      blocks.push({ text: clean(item.text), section, page });
    }
    for (const child of item.children ?? []) visit(resolve(child.$ref), depth + 1);
  };
  visit(doc.body ?? null, 0);
  if (!layer || !blocks.some((b) => hasArabic(b.text))) return { title: title || fallbackTitle, blocks };
  let out: ParsedDoc = { title, blocks };
  for (let pass = 0; pass < UNREVERSE_PASSES; pass++) {
    const vocab = vocabulary([out.title, ...out.blocks.flatMap((b) => [b.text, ...b.section])]);
    const fix = (s: string) => unreverse(s, vocab);
    const next = { title: fix(out.title), blocks: out.blocks.map((b) => ({ ...b, text: fix(b.text), section: b.section.map(fix) })) };
    if (JSON.stringify(next) === JSON.stringify(out)) break;
    out = next;
  }
  return { title: out.title || fallbackTitle, blocks: out.blocks };
}

// Markdown and plain text are read here; # headings become the section path.
export function fromText(text: string, fallbackTitle: string, markdown: boolean): ParsedDoc {
  const blocks: Block[] = [];
  let title = '';
  let section: string[] = [];
  let para: string[] = [];
  const flush = () => { const t = clean(para.join(' ')); if (t) blocks.push({ text: t, section, page: null }); para = []; };
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const h = markdown ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (h) {
      flush();
      const level = h[1].length;
      if (level === 1 && !title) { title = clean(h[2]); section = []; continue; }
      section = [...section.slice(0, level - 2 < 0 ? 0 : level - 2), clean(h[2])];
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    para.push(line);
  }
  flush();
  return { title: title || fallbackTitle, blocks };
}

const TEXT_TYPES = new Set(['md', 'txt']);
export const typeOf = (file: string) => path.extname(file).slice(1).toLowerCase();

export interface ParseOutcome { file: string; doc: ParsedDoc | null; error: string | null }

// Docling loads its models once per run, so files go to it in batches; one output per input, named by its stem.
export class DocumentParser {
  private readonly config: Config;

  constructor(config: Config) { this.config = config; }

  docling(): string | null { return path.isAbsolute(this.config.documentsDocling) ? (fs.existsSync(this.config.documentsDocling) ? this.config.documentsDocling : null) : findOnPath(this.config.documentsDocling); }

  pdftotext(): string | null {
    const c = this.config.documentsPdftotext;
    if (path.isAbsolute(c)) return fs.existsSync(c) ? c : null;
    const found = findOnPath(c);
    if (found || process.platform !== 'win32') return found;
    // Git for Windows carries pdftotext in its own tool folders, outside PATH.
    const git = findOnPath(this.config.git);
    return git ? ['ucrt64', 'mingw64'].map((d) => path.join(path.dirname(path.dirname(git)), d, 'bin', `${c}.exe`)).find((p) => fs.existsSync(p)) ?? null : null;
  }

  // The PDF's own text, read only for a PDF in which Docling found Arabic; without pdftotext, Docling's text stands.
  private async layerOf(root: string, file: string, doc: DoclingDoc, outDir: string): Promise<TextLayer | undefined> {
    if (typeOf(file) !== 'pdf' || !(doc.texts ?? []).some((t) => t.text && hasArabic(t.text))) return undefined;
    const command = this.pdftotext();
    if (!command) return undefined;
    const out = path.join(outDir, `${path.parse(file).name}.layer.txt`);
    const run = await runProcess(command, ['-enc', 'UTF-8', path.join(root, file), out], { cwd: outDir, timeoutMs: this.config.documentsDoclingTimeoutMs, outputLimitChars: this.config.outputLimitChars });
    if (run.exitCode !== 0 || !fs.existsSync(out)) return undefined;
    return { pages: pagesOf(fs.readFileSync(out, 'utf8')), minAgreement: this.config.documentsLayerAgreement };
  }

  async parse(root: string, files: string[]): Promise<ParseOutcome[]> {
    const out: ParseOutcome[] = [];
    const heavy: string[] = [];
    for (const file of files) {
      if (!TEXT_TYPES.has(typeOf(file))) { heavy.push(file); continue; }
      try { out.push({ file, doc: fromText(fs.readFileSync(path.join(root, file), 'utf8'), path.basename(file), typeOf(file) === 'md'), error: null }); } catch (error) { out.push({ file, doc: null, error: (error as Error).message }); }
    }
    for (let i = 0; i < heavy.length; i += this.config.documentsDoclingBatch) out.push(...await this.withDocling(root, heavy.slice(i, i + this.config.documentsDoclingBatch)));
    return out;
  }

  private async withDocling(root: string, files: string[]): Promise<ParseOutcome[]> {
    const command = this.docling();
    if (!command) return files.map((file) => ({ file, doc: null, error: `Docling was not found (${this.config.documentsDocling}); install it with uv tool install docling, or set ACC_DOCUMENTS_DOCLING.` }));
    // Two inputs with one stem would write one output; each goes in its own run then.
    const stems = new Map<string, string[]>();
    for (const f of files) { const s = path.parse(f).name; stems.set(s, [...(stems.get(s) ?? []), f]); }
    const first = [...stems.values()].map((g) => g[0]);
    const later = [...stems.values()].flatMap((g) => g.slice(1));
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-docling-'));
    try {
      const run = await runProcess(command, ['--to', 'json', '--output', outDir, ...first.map((f) => path.join(root, f))], { cwd: outDir, timeoutMs: this.config.documentsDoclingTimeoutMs, outputLimitChars: this.config.outputLimitChars, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      const said = run.stderr.trim().split(/\r?\n/).filter((l) => /error|failed/i.test(l)).slice(-1)[0] ?? `exit ${run.exitCode}`;
      const results: ParseOutcome[] = [];
      for (const file of first) {
        const json = path.join(outDir, `${path.parse(file).name}.json`);
        if (!fs.existsSync(json)) { results.push({ file, doc: null, error: run.outcome === 'exited' ? `Docling wrote nothing for it: ${said}` : `Docling ${run.outcome}` }); continue; }
        let doc: DoclingDoc;
        try { doc = JSON.parse(fs.readFileSync(json, 'utf8')) as DoclingDoc; } catch (error) {
          results.push({ file, doc: null, error: `Docling's output could not be read: ${(error as Error).message}` });
          continue;
        }
        results.push({ file, doc: fromDocling(doc, path.basename(file), await this.layerOf(root, file, doc, outDir)), error: null });
      }
      return later.length ? [...results, ...await this.withDocling(root, later)] : results;
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  }
}
