import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { DocumentCitation, DocumentHit, DocumentsAnswerResponse, DocumentsSearchResponse, DocumentsState, ProjectKind } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isSensitive, type FileEntry } from '../artifacts/index.ts';
import type { ChatService } from '../models/index.ts';
import { chunksOf } from './chunk.ts';
import { DocumentEmbedder, DocumentReranker, type Metered } from './models.ts';
import { DocumentParser, typeOf } from './parse.ts';
import { DocumentStore, NO_PAGE, type ChunkRow, type Found } from './store.ts';

export interface DocProject { id: string; name: string; path: string; kind: ProjectKind }
// How a search runs; the evaluation compares these on the same questions.
export interface SearchMode { words: boolean; meaning: boolean; rerank: boolean }
export const FULL: SearchMode = { words: true, meaning: true, rerank: true };

const hitOf = (p: DocProject, f: Found): DocumentHit => ({
  projectId: p.id, projectName: p.name, path: f.row.path, title: f.row.title, section: f.row.section,
  page: f.row.page === NO_PAGE ? null : f.row.page, pageTo: f.row.page_to === NO_PAGE ? null : f.row.page_to, text: f.row.text, score: Number(f.score.toFixed(6)),
});

// Reciprocal rank fusion, for the cases LanceDB's hybrid query does not cover: one list missing, or several projects.
export function fuse(lists: Found[][], k = 60): Found[] {
  const by = new Map<string, Found>();
  for (const list of lists) list.forEach((f, i) => {
    const kept = by.get(f.row.id);
    by.set(f.row.id, { row: f.row, score: (kept?.score ?? 0) + 1 / (k + i + 1) });
  });
  return [...by.values()].sort((a, b) => b.score - a.score);
}

// Said in the request itself: a small local model left to infer the language answered an English question in Chinese.
export const answerLanguage = (question: string): string => (/\p{Script=Arabic}/u.test(question) ? 'Arabic' : 'English');

// Citations are the passage numbers the model put in square brackets, kept only where such a passage exists.
export function citationsOf(answer: string, hits: DocumentHit[]): DocumentCitation[] {
  const used = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].filter((n) => n >= 1 && n <= hits.length).sort((a, b) => a - b);
  return used.map((n) => ({ n, path: hits[n - 1].path, page: hits[n - 1].page, section: hits[n - 1].section, projectId: hits[n - 1].projectId }));
}

// Retrieval over a person's documents: Docling reads them, bge-m3 and an n-gram word index find them in LanceDB,
// reciprocal rank fusion joins the two, and a local cross-encoder can re-order them (off unless measured to help).
export class DocumentIndex {
  private readonly config: Config;
  private readonly files: (root: string) => FileEntry[];
  private readonly chat: () => ChatService | null;
  readonly parser: DocumentParser;
  readonly embedder: DocumentEmbedder;
  readonly reranker: DocumentReranker;
  private readonly running = new Map<string, Promise<DocumentsState>>();
  // Why the last pass of a project stopped, until one finishes.
  private readonly failed = new Map<string, string>();

  constructor(config: Config, files: (root: string) => FileEntry[], chat: () => ChatService | null, metered?: Metered) {
    this.config = config;
    this.files = files;
    this.chat = chat;
    this.parser = new DocumentParser(config);
    this.embedder = new DocumentEmbedder(config, metered);
    this.reranker = new DocumentReranker(config, metered);
  }

  // A non-code project's documents are all its readable files; a software project's are its PDF and Office files.
  wanted(p: DocProject): FileEntry[] {
    const types = new Set(p.kind === 'software' ? this.config.documentsSoftwareTypes : this.config.documentsTypes);
    return this.files(p.path).filter((f) => types.has(typeOf(f.path)) && !isSensitive(f.path) && f.bytes > 0 && f.bytes <= this.config.documentsMaxFileBytes).slice(0, this.config.documentsMaxFiles);
  }

  async state(p: DocProject): Promise<DocumentsState> {
    const store = new DocumentStore(this.config, p.id);
    const m = store.manifest();
    const notes = Object.entries(m.files);
    return {
      projectId: p.id, files: notes.filter(([, n]) => !n.error).length, chunks: await store.count().catch(() => 0), indexedAt: m.indexedAt, running: this.running.has(p.id),
      skipped: notes.filter(([, n]) => n.error).map(([file, n]) => ({ path: file, reason: n.error! })), problem: this.failed.get(p.id) ?? (this.parser.docling() ? null : `Docling was not found (${this.config.documentsDocling}); PDF and Office files cannot be read.`),
    };
  }

  // A file's passages in the order they were stored; null when the file is not indexed.
  async document(p: DocProject, file: string): Promise<string | null> {
    if (!this.indexedFiles(p).includes(file)) return null;
    const rows = await new DocumentStore(this.config, p.id).chunksOf(file);
    return rows.length ? rows.map((r) => r.text).join('\n\n') : null;
  }

  // The stored passages of the named files, for a client delivery; a file that is not indexed gives none.
  async chunks(p: DocProject, files: string[]): Promise<{ path: string; title: string; section: string; page: number | null; text: string; vector: number[] }[]> {
    const indexed = new Set(this.indexedFiles(p));
    const store = new DocumentStore(this.config, p.id);
    const out: { path: string; title: string; section: string; page: number | null; text: string; vector: number[] }[] = [];
    for (const file of files) {
      if (!indexed.has(file)) continue;
      for (const r of await store.chunksOf(file)) out.push({ path: r.path, title: r.title, section: r.section, page: r.page === NO_PAGE ? null : r.page, text: r.text, vector: Array.from(r.vector ?? []) });
    }
    return out;
  }

  indexedFiles(p: DocProject): string[] { return Object.entries(new DocumentStore(this.config, p.id).manifest().files).filter(([, n]) => !n.error).map(([file]) => file); }

  forget(projectId: string): void { new DocumentStore(this.config, projectId).remove(); }

  // Only files that changed since the last pass are read again; one pass per project at a time.
  index(p: DocProject): Promise<DocumentsState> {
    const busy = this.running.get(p.id);
    if (busy) return busy;
    const pass = this.pass(p)
      .then((s) => { this.failed.delete(p.id); return s; }, (e: unknown) => { this.failed.set(p.id, `Reading the documents stopped: ${(e as Error).message}`); throw e; })
      .finally(() => this.running.delete(p.id));
    this.running.set(p.id, pass);
    return pass;
  }

  private async pass(p: DocProject): Promise<DocumentsState> {
    // A folder that is gone (an unplugged drive) would read as every file deleted and empty the index.
    if (!fs.existsSync(p.path)) throw new Error(`${p.path} cannot be read; the index is kept as it was.`);
    const store = new DocumentStore(this.config, p.id);
    const m = store.manifest();
    // Vectors of another model cannot be compared with this one's: a model change re-reads everything.
    const all = m.model !== this.config.documentsEmbedModel;
    const wanted = this.wanted(p);
    const seen = new Set(wanted.map((f) => f.path));
    const gone = Object.keys(m.files).filter((f) => !seen.has(f));
    const changed = wanted.filter((f) => all || m.files[f.path]?.bytes !== f.bytes || m.files[f.path]?.modifiedAt !== f.modifiedAt || !!m.files[f.path]?.error);
    if (gone.length) { await store.replace(gone, []); for (const f of gone) delete m.files[f]; }
    for (let i = 0; i < changed.length; i += this.config.documentsDoclingBatch) {
      const batch = changed.slice(i, i + this.config.documentsDoclingBatch);
      const parsed = await this.parser.parse(p.path, batch.map((f) => f.path));
      const rows: ChunkRow[] = [];
      const failed = new Set<string>();
      for (const r of parsed) {
        const entry = batch.find((f) => f.path === r.file)!;
        const chunks = r.doc ? chunksOf(r.doc, this.config.documentsChunkChars) : [];
        let vectors: number[][] = [];
        let error = r.error ?? (r.doc && !chunks.length ? 'No text was found in it.' : null);
        if (chunks.length) {
          try { vectors = await this.embedder.embed(chunks.map((c) => c.context)); } catch (e) { error = (e as Error).message; }
        }
        if (!error) chunks.forEach((c, n) => rows.push({ id: createHash('sha1').update(`${p.id}:${r.file}#${n}`).digest('hex'), path: r.file, title: c.title, section: c.section, page: c.page ?? NO_PAGE, page_to: c.pageTo ?? NO_PAGE, text: c.text, context: c.context, vector: vectors[n] }));
        // A read that fails keeps the passages of the last good read; the file is tried again next pass.
        if (error) failed.add(r.file);
        m.files[r.file] = { bytes: entry.bytes, modifiedAt: entry.modifiedAt, chunks: error ? m.files[r.file]?.chunks ?? 0 : chunks.length, error };
      }
      await store.replace(batch.map((f) => f.path).filter((f) => !failed.has(f)), rows);
      store.saveManifest({ ...m, model: this.config.documentsEmbedModel });
    }
    store.saveManifest({ ...m, model: this.config.documentsEmbedModel, indexedAt: new Date().toISOString() });
    return this.state(p);
  }

  async search(projects: DocProject[], query: string, limit = this.config.documentsSearchLimit, mode: SearchMode = FULL): Promise<DocumentsSearchResponse> {
    const problems: string[] = [];
    const pool = Math.max(limit, this.config.documentsRerankPool);
    let vector: number[] | null = null;
    if (mode.meaning) {
      try { [vector] = await this.embedder.embed([query]); } catch (e) { problems.push(`Searching by meaning failed: ${(e as Error).message}`); }
    }
    const lists: { p: DocProject; found: Found[] }[] = [];
    for (const p of projects) {
      const store = new DocumentStore(this.config, p.id);
      try {
        const found = mode.words && vector ? await store.hybrid(query, vector, pool)
          : vector ? await store.nearest(vector, pool)
            : mode.words ? await store.words(query, pool) : [];
        lists.push({ p, found });
      } catch (e) { problems.push(`${p.name}: ${(e as Error).message}`); }
    }
    const owner = new Map<string, DocProject>();
    for (const { p, found } of lists) for (const f of found) owner.set(f.row.id, p);
    let ranked = lists.length === 1 ? lists[0].found : fuse(lists.map((l) => l.found));
    let reranked = false;
    if (mode.rerank && this.config.documentsRerank && ranked.length > 1) {
      const top = ranked.slice(0, pool);
      try {
        const scores = await this.reranker.score(query, top.map((f) => f.row.context));
        ranked = top.map((f, i) => ({ row: f.row, score: scores[i] })).sort((a, b) => b.score - a.score);
        reranked = true;
      } catch (e) { problems.push(`The cross-encoder could not re-order the results: ${(e as Error).message}`); }
    }
    return { query, hits: ranked.slice(0, limit).map((f) => hitOf(owner.get(f.row.id)!, f)), how: { words: mode.words, meaning: vector !== null, reranked }, problems };
  }

  async answer(projects: DocProject[], question: string): Promise<DocumentsAnswerResponse> {
    const found = await this.search(projects, question, this.config.documentsAnswerChunks);
    const chat = this.chat();
    if (!chat) return { question, answer: '', model: '', citations: [], hits: found.hits, problems: [...found.problems, 'No chat model is set up, so only the passages are shown.'] };
    if (!found.hits.length) return { question, answer: '', model: chat.id, citations: [], hits: [], problems: [...found.problems, 'No document passage matched the question.'] };
    const passages = found.hits.map((h, i) => `[${i + 1}] ${h.title}${h.section ? ` > ${h.section}` : ''}${h.page ? ` (page ${h.page})` : ''}\n${h.text}`).join('\n\n');
    const answer = (await chat.complete([{ role: 'system', content: this.config.documentsAnswerPrompt }, { role: 'user', content: `Passages:\n\n${passages}\n\nQuestion: ${question}\n\nAnswer in ${answerLanguage(question)}, and cite the passage numbers you use in square brackets.` }], { maxTokens: this.config.documentsAnswerMaxTokens })).trim();
    const citations = citationsOf(answer, found.hits);
    const unsure = citations.length ? [] : ['The answer names no passage; check it against the passages below.'];
    return { question, answer, model: chat.id, citations, hits: found.hits, problems: [...found.problems, ...unsure] };
  }
}
