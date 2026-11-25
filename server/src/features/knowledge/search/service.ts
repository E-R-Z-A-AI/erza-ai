import type { AgentOutlineResponse, KnowledgeHit, KnowledgeIndexState, KnowledgeSearchResponse, KnowledgeSemanticState, KnowledgeStrategy, ProjectKind } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { type ArtifactIndex, type FileEntry, isPreviewable, isSensitive, originResolver, type SessionActivity } from '../../artifacts/index.ts';
import type { ModelServices } from '../../models/index.ts';
import { EmbeddingJob } from './embed.ts';
import { type Extracted, extract, NOT_TEXT, UNSUPPORTED } from './extract.ts';
import { isFast } from './fast.ts';
import { pdfUnits, SCANNED_PDF } from './pdf.ts';
import { fuse } from './hybrid.ts';
import { gitIgnored, isIgnored } from './ignored.ts';
import { LANE, ModelLane } from './lane.ts';
import { MediaQueue, mediaPlan, mediaState, mediaWaiting } from './media.ts';
import { OFFICE_TYPES } from './office.ts';
import { toPassages } from './passages.ts';
import { queryTerms, rank } from './rank.ts';
import { mergeRanked, QuestionRestater } from './restate.ts';
import { boost, steeringScopes } from './scopes.ts';
import { snippet } from './snippet.ts';
import { type FileRow, IndexStore, type PassageRow } from './store.ts';
import { hasSymbols, outlineOf } from './symbols.ts';
import { VectorStore } from './vectors.ts';
import { countPerf } from '../../../shared/perf-counters.ts';

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

export interface SearchProject { id: string; path: string; retrieval?: KnowledgeStrategy; kind?: ProjectKind }
// Given the files found, best first, the files to show, best first: the graph strategy's widening.
export type Expander = (files: string[], limit: number) => { path: string; score: number; via: KnowledgeHit['via'] | null }[];
// fastCoverage overrides the configured threshold (the benchmark varies it).
// asIs: the index is searched as it stands, without walking the folder first; a search across every project would walk them all.
export interface SearchOptions { strategy?: KnowledgeStrategy; expand?: Expander; fastCoverage?: number; asIs?: boolean }
export type SearchModels = Pick<ModelServices, 'embeddings' | 'ocr' | 'transcriber'> & Partial<Pick<ModelServices, 'chat'>>;

const EMPTY: KnowledgeIndexState = { files: 0, passages: 0, indexedAt: null, durationMs: null, added: 0, updated: 0, removed: 0, skipped: [], skippedTotal: 0, truncated: false, semantic: null, media: { ocr: 0, transcribed: 0, skipped: [], skippedTotal: 0 } };

// Freshness: a search re-checks the folder whenever the artifact walk is newer than the one last synced, so it
// reflects changes at most artifactCacheMs old; reindex forces a fresh walk. Only changed files are read again.
// "name/" is a folder, a path is one file, a bare name is any file or folder whose name starts with it.
export const skipped = (file: string, rules: string[]): boolean => rules.some((r) => (r.endsWith('/') ? file.startsWith(r) || file.includes(`/${r}`) : r.includes('/') ? file === r : file.split('/').some((part) => part.startsWith(r))));

export class KnowledgeSearch {
  private readonly config: Config;
  private readonly artifacts: ArtifactIndex;
  private readonly synced = new Map<string, FileEntry[]>();
  private readonly running = new Map<string, { pass: Promise<boolean>; priority: { background: boolean } }>();
  private requests = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly kicked = new Map<string, string>();
  private readonly reading = new Map<string, { done: number; total: number }>();
  private readonly models: SearchModels;
  private readonly lane = new ModelLane();
  private readonly embedder: EmbeddingJob;
  private readonly media: MediaQueue;
  private readonly restater: QuestionRestater;
  // One question searched across many projects is embedded once.
  private readonly asked = new Map<string, Promise<Float32Array | null>>();

  private readonly onSynced: (projectId: string) => void;

  constructor(config: Config, artifacts: ArtifactIndex, models: SearchModels, onSynced: (projectId: string) => void = () => {}) {
    this.config = config;
    this.onSynced = onSynced;
    this.artifacts = artifacts;
    this.models = models;
    this.restater = new QuestionRestater(config);
    this.embedder = new EmbeddingJob(config, models, this.lane);
    this.media = new MediaQueue(config, models, (id) => this.embedder.kick(id, false), this.lane);
  }

  state(projectId: string): KnowledgeIndexState {
    if (!IndexStore.exists(this.config.dataDir, projectId)) return { ...EMPTY, semantic: this.semanticOf(null, 0) };
    return this.withStore(projectId, (store) => this.stateOf(store));
  }

  // Files read so far by the pass running now; null when none is running.
  progress(projectId: string): { done: number; total: number } | null { return this.reading.get(projectId) ?? null; }

  // The indexed files of a project with an index, for what is built from them (the project card).
  indexedFiles(projectId: string): { path: string; modifiedAt: string }[] {
    return IndexStore.ifExists(this.config.dataDir, projectId, (store) => store.files().filter((f) => f.skip === null && f.bytes >= 0)) ?? [];
  }

  // background: queued work that gives way to the person's own requests between batches.
  async reindex(project: SearchProject, background = false): Promise<KnowledgeIndexState> {
    await this.sync(project, true, background);
    this.background(project, true);
    return this.withStore(project.id, (store) => this.stateOf(store));
  }

  // The symbols of one indexed file, for reading only the lines needed; lines is null for a file that is not plain text.
  async outline(project: SearchProject, relative: string): Promise<AgentOutlineResponse> {
    const file = relative.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    await this.forPerson(() => this.ready(project));
    return this.withStore(project.id, (store) => {
      const found = store.outline(file);
      if (!found || found.file.skip !== null) return { path: file, found: false, bytes: 0, lines: null, outlined: false, symbols: [] };
      return { path: file, found: true, bytes: found.file.bytes, lines: found.file.lines, outlined: hasSymbols(found.file.type), symbols: found.symbols };
    });
  }

  // The whole text of one indexed file, rebuilt from its passages; null when the file is not indexed as text.
  async document(project: SearchProject, relative: string): Promise<string | null> {
    const file = relative.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    await this.forPerson(() => this.ready(project));
    return this.withStore(project.id, (store) => (store.outline(file)?.file.skip === null ? store.texts([file]).map((t) => t.text).join('\n') : null));
  }

  search(project: SearchProject, query: string, limit: number, sessions: SessionActivity[], options: SearchOptions = {}): Promise<KnowledgeSearchResponse> {
    return this.forPerson(() => this.searchNow(project, query, limit, sessions, options));
  }

  private async searchNow(project: SearchProject, query: string, limit: number, sessions: SessionActivity[], options: SearchOptions): Promise<KnowledgeSearchResponse> {
    const terms = queryTerms(query, this.config.knowledgeQueryTerms);
    if (!options.asIs) await this.ready(project);
    const c = this.config;
    const rankOptions = { pool: c.knowledgeCandidatePool, nameWeight: c.knowledgeNameWeight, perFile: c.knowledgeHitsPerFile, strongCoverage: c.knowledgeStrongCoverage, sizeExponent: c.knowledgeSizeExponent };
    let found = this.withStore(project.id, (store) => rank(store, terms, rankOptions));
    const fastPath = isFast(query, terms, found.ranked[0]?.row, options.fastCoverage ?? c.knowledgeFastCoverage);
    const restated = fastPath ? null : await this.restater.of(query, this.models.chat?.() ?? null);
    const extra = restated ? queryTerms(restated, c.knowledgeQueryTerms).filter((t) => !terms.includes(t)) : [];
    if (extra.length) found = this.withStore(project.id, (store) => mergeRanked(found, rank(store, extra, rankOptions), c.knowledgeHitsPerFile));
    const { ranked, total } = found;
    const shownTerms = [...terms, ...extra];
    const meaning = fastPath || (terms.length > 0 && terms.every((t) => [...t].length < c.knowledgeMeaningMinChars)) ? null : await this.queryVector(project.id, query);
    const near = meaning ? await this.nearest(project.id, meaning) : [];
    return this.withStore(project.id, (store) => {
      const rows = new Map(store.byIds(near.map((n) => n.id)).map((r) => [r.id, r]));
      const judged = meaning && near.length ? new VectorStore(store).filesWith(meaning.service, [...new Set(ranked.map((r) => r.row.path))]) : new Set<string>();
      const { fused: base, meaningOnly } = near.length
        ? fuse(ranked, near.flatMap((n) => { const row = rows.get(n.id); return row ? [{ row, similarity: n.score }] : []; }), this.config.knowledgeRrfK, this.config.knowledgeSemanticWeight, this.config.knowledgeSemanticConfident, (file) => judged.has(file))
        : { fused: ranked.map((r) => ({ ...r, byMeaning: false })), meaningOnly: 0 };
      const steering = steeringScopes(project.path, c, shownTerms);
      const fused = steering ? boost(base, steering, c.knowledgeScopeBoost, (paths) => store.firstPassages(paths)) : base;
      const origin = originResolver(project.path, sessions, this.config.provenanceToleranceMs, this.config.artifactRecentMs);
      const hit = (row: PassageRow, score: number, partial: boolean): KnowledgeHit => {
        const { lines, ...marked } = snippet(row.text, shownTerms, this.config.knowledgeSnippetChars);
        const locations = JSON.parse(row.locations) as string[];
        const location = locations[Math.min(lines, locations.length - 1)] ?? null;
        return { path: row.path, type: row.type, previewable: isPreviewable(row.path), location, score, modifiedAt: row.modifiedAt, origin: origin(row), partial, ...marked };
      };
      // A passage whose text another file already showed is that file's copy: listed under it, not shown twice.
      const shown = new Map<string, KnowledgeHit>();
      let copies = 0;
      for (const { row, score, partial, byMeaning } of fused) {
        const first = shown.get(row.text);
        if (first) {
          if (first.path !== row.path && !first.copies?.includes(row.path)) { (first.copies ??= []).push(row.path); copies++; }
          continue;
        }
        if (shown.size === limit) continue;
        shown.set(row.text, { ...hit(row, score, partial), ...(byMeaning && { byMeaning }) });
      }
      let hits = [...shown.values()];
      if (options.expand && !fastPath) {
        const order = options.expand([...new Set(hits.map((h) => h.path))], limit);
        const found = new Set(hits.map((h) => h.path));
        const reached = new Map(store.firstPassages(order.filter((o) => !found.has(o.path)).map((o) => o.path)).map((r) => [r.path, r]));
        hits = order.flatMap((o) => {
          if (found.has(o.path)) return hits.filter((h) => h.path === o.path);
          const row = reached.get(o.path);
          return row ? [{ ...hit(row, Number(o.score.toFixed(4)), true), ...(o.via && { via: o.via }) }] : [];
        }).slice(0, limit);
      }
      const index = this.stateOf(store);
      const sem = index.semantic;
      const pending = hits.length < this.config.knowledgeFewHits && sem && !sem.error && sem.vectors < sem.passages ? { done: sem.vectors, total: sem.passages } : null;
      const steer = { ...(extra.length && restated && { restated }), ...(steering && { scopes: steering.scopes.map((s) => s.id) }) };
      return { query, hits, total: total + meaningOnly - copies, index, strategy: options.strategy ?? 'routing', fastPath, meaningPending: pending, ...(Object.keys(steer).length && { steer }) };
    });
  }

  // The index brought up to date with the folder; background reading starts only when there is something new for it:
  // a changed index, a model service set up since, media left waiting by the last pass, or the first look since start.
  async ready(project: SearchProject, background = false): Promise<void> {
    const changed = await this.sync(project, false, background);
    const services = [this.models.embeddings(), this.models.ocr(), this.models.transcriber()].map((s) => s?.id ?? '').join('|');
    if (!changed && this.kicked.get(project.id) === services && !this.media.waiting(project.id)) return;
    this.kicked.set(project.id, services);
    this.background(project, false);
  }

  // Resolves once the project's OCR, transcription and embedding work started so far has finished.
  async idle(projectId: string): Promise<void> { await Promise.all([this.media.idle(projectId), this.embedder.idle(projectId)]); }

  private background(project: SearchProject, fresh: boolean): void {
    this.media.kick(project, fresh);
    this.embedder.kick(project.id, fresh);
  }

  // Asked only once some passages carry this service's vectors; a failure leaves the search to words alone.
  private async queryVector(projectId: string, query: string): Promise<{ service: string; vector: Float32Array } | null> {
    const service = this.models.embeddings();
    if (!service || !IndexStore.ifExists(this.config.dataDir, projectId, (store) => (this.stateOf(store).semantic?.vectors ?? 0) > 0)) return null;
    const key = `${service.id}\0${query}`;
    let pending = this.asked.get(key);
    if (!pending) {
      pending = this.embedQuestion(projectId, service, query);
      this.asked.set(key, pending);
      if (this.asked.size > this.config.knowledgeQuestionVectorCache) this.asked.delete(this.asked.keys().next().value!);
      void pending.then((v) => { if (!v) this.asked.delete(key); });
    }
    const vector = await pending;
    return vector ? { service: service.id, vector } : null;
  }

  private async embedQuestion(projectId: string, service: NonNullable<ReturnType<SearchModels['embeddings']>>, query: string): Promise<Float32Array | null> {
    // Counted from the asking: past it the search answers by words alone, which is not a fault of the service.
    const limit = AbortSignal.timeout(this.config.knowledgeQuestionEmbedTimeoutMs);
    try {
      const [vector] = await this.lane.run(LANE.question, () => service.embed([query], 'query', limit), limit);
      if (vector?.length !== service.dimensions) throw new Error(`expected a query vector of ${service.dimensions} dimensions`);
      return vector;
    } catch (error) {
      if (limit.aborted) return null;
      IndexStore.ifExists(this.config.dataDir, projectId, (store) => new VectorStore(store).setNote({ service: service.id, error: `Embedding the question failed: ${(error as Error).message}` }));
      return null;
    }
  }

  // What the preview would open, Office, the formats listed as unreadable, and media a configured service reads.
  private indexable(f: FileEntry): boolean {
    return !isSensitive(f.path) && !skipped(f.path, this.config.knowledgeSkipPaths) && (isPreviewable(f.path) || OFFICE_TYPES.has(f.type) || f.type === 'pdf' || Object.hasOwn(UNSUPPORTED, f.type) || mediaPlan(this.models, f.type) !== null);
  }

  private semanticOf(store: IndexStore | null, passages: number): KnowledgeSemanticState | null {
    const service = this.models.embeddings();
    if (!service) return null;
    const vectors = store && new VectorStore(store);
    const note = vectors?.note();
    const read = vectors?.progress(service.id, this.config.knowledgeEmbedCode) ?? { passages, vectors: 0 };
    return { service: service.id, vectors: read.vectors, passages: read.passages, error: note?.service === service.id ? note.error : null };
  }

  private async nearest(projectId: string, meaning: { service: string; vector: Float32Array }): Promise<{ id: number; score: number }[]> {
    const store = IndexStore.open(this.config.dataDir, projectId);
    try {
      return await new VectorStore(store).nearest(meaning.service, meaning.vector, this.config.knowledgeSemanticPool, this.config.knowledgeSemanticMinScore, this.config.knowledgeVectorBatch, yieldTurn);
    } finally { store.close(); }
  }

  private withStore<T>(projectId: string, run: (store: IndexStore) => T): T {
    const store = IndexStore.open(this.config.dataDir, projectId);
    try { return run(store); } finally { store.close(); }
  }

  // One pass per project at a time; a request that arrives during it waits for the same pass. True when the folder was read again.
  // A person who joins a background pass makes it theirs, so it stops giving way.
  private sync(project: SearchProject, fresh: boolean, background = false): Promise<boolean> {
    const busy = this.running.get(project.id);
    if (busy) { if (!background) busy.priority.background = false; return busy.pass; }
    const priority = { background };
    const pass = this.syncPass(project, fresh, priority).finally(() => this.running.delete(project.id));
    this.running.set(project.id, { pass, priority });
    return pass;
  }

  // A request of the person's own while it runs: background passes wait between batches until none is left.
  private async forPerson<T>(run: () => Promise<T>): Promise<T> {
    this.requests++;
    try { return await run(); } finally {
      if (--this.requests === 0) for (const wake of this.waiting.splice(0)) wake();
    }
  }

  // Bounded, so a steady stream of requests slows background work down without stopping it.
  private giveWay(): Promise<void> {
    if (this.requests === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.config.knowledgeBackgroundYieldMs);
      this.waiting.push(() => { clearTimeout(timer); resolve(); });
    });
  }

  // Files are read in small batches with a yield between them, so a first index of a large folder never stalls
  // session streams and approvals served by the same process.
  private async syncPass(project: SearchProject, fresh: boolean, priority: { background: boolean }): Promise<boolean> {
    const started = performance.now();
    const { files, truncated } = await this.artifacts.filesAsync(project.path, fresh);
    const store = IndexStore.open(this.config.dataDir, project.id);
    try {
      if (!fresh && this.synced.get(project.id) === files && store.stats()) return false;
      countPerf('sync-pass');
      const limits = { maxFileBytes: this.config.knowledgeMaxFileBytes, maxInflatedBytes: this.config.knowledgeMaxInflatedBytes, headingChars: this.config.knowledgeHeadingChars, pdfMaxPages: this.config.knowledgePdfMaxPages, pdfTimeoutMs: this.config.knowledgePdfTimeoutMs, pdfMinPageChars: this.config.knowledgePdfMinPageChars };
      const known = new Map(store.files().map((r) => [r.path, r]));
      let added = 0;
      let updated = 0;
      let unread = false;
      // Generated output the repository ignores is not knowledge; a file indexed before it was ignored leaves the index.
      const ignored = await gitIgnored(this.config, project.path);
      const wanted = files.filter((f) => this.indexable(f) && !isIgnored(f.path, ignored));
      this.reading.set(project.id, { done: 0, total: wanted.length });
      for (let i = 0; i < wanted.length; i += this.config.knowledgeIndexBatch) {
        this.reading.set(project.id, { done: i, total: wanted.length });
        const read: { f: FileEntry; held: FileRow | undefined; got: Extracted }[] = [];
        for (const f of wanted.slice(i, i + this.config.knowledgeIndexBatch)) {
          const held = known.get(f.path);
          known.delete(f.path);
          if (held && held.bytes === f.bytes && held.modifiedAt === f.modifiedAt && held.type === f.type) continue;
          const plan = mediaPlan(this.models, f.type);
          let got: Extracted | { scanned: true };
          if (f.type === 'pdf') {
            got = await pdfUnits(project.path, f.path, f.bytes, limits);
            if ('scanned' in got) got = { skip: plan && !('skip' in plan) && plan.kind === 'ocr' ? mediaWaiting(plan) : SCANNED_PDF };
          } else got = plan ? { skip: mediaWaiting(plan) } : extract(project.path, f.path, f.type, f.bytes, limits);
          read.push({ f, held, got });
        }
        store.transaction(() => {
          for (const { f, held, got } of read) {
            // A file that could not be opened (locked, no access) is stored with an impossible size, so the next sync retries it.
            const bytes = 'transient' in got && got.transient ? -1 : f.bytes;
            if (bytes === -1) unread = true;
            const lined = 'units' in got && !OFFICE_TYPES.has(f.type) && f.type !== 'pdf' && !mediaPlan(this.models, f.type);
            store.put({ path: f.path, bytes, modifiedAt: f.modifiedAt, type: f.type, skip: 'skip' in got ? got.skip : null }, 'units' in got ? toPassages(got.units, this.config.knowledgePassageChars) : [], lined ? outlineOf(f.type, got.units, this.config.knowledgeSymbolsMax) : undefined);
            if (held) updated++; else added++;
          }
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (priority.background) await this.giveWay();
      }
      store.transaction(() => {
        for (const gone of known.keys()) store.remove(gone);
        store.setStats({ indexedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), added, updated, removed: known.size, truncated });
      });
      // An unchanged folder is not walked again, so a file that could not be opened is retried by the next search instead.
      if (unread) this.synced.delete(project.id); else this.synced.set(project.id, files);
      if (added || updated || known.size) this.onSynced(project.id);
      return true;
    } finally { this.reading.delete(project.id); store.close(); }
  }

  // Counted once per change of the index and kept in it; a request that finds the index as it was reads the saved state.
  private stateOf(store: IndexStore): KnowledgeIndexState {
    const tag = `${this.models.embeddings()?.id ?? ''}|${this.config.knowledgeEmbedCode}|${this.config.pageSize}`;
    const held = store.saved<KnowledgeIndexState>('state');
    if (held && held.tag === tag && held.version === store.version()) return held.value;
    countPerf('index-state');
    const state = this.countState(store);
    try { store.save('state', tag, state); } catch { /* read-only or busy: counted again next time */ }
    return state;
  }

  private countState(store: IndexStore): KnowledgeIndexState {
    const stats = store.stats();
    const counts = store.counts();
    return {
      files: counts.files, passages: counts.passages, indexedAt: stats?.indexedAt ?? null, durationMs: stats?.durationMs ?? null,
      added: stats?.added ?? 0, updated: stats?.updated ?? 0, removed: stats?.removed ?? 0, truncated: stats?.truncated ?? false,
      skipped: store.skipped(this.config.pageSize, NOT_TEXT), skippedTotal: counts.skipped,
      semantic: this.semanticOf(store, counts.passages), media: mediaState(store, this.config.pageSize),
    };
  }
}
