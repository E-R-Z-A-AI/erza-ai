import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';

export interface ChunkRow { id: string; path: string; title: string; section: string; page: number; page_to: number; text: string; context: string; vector: number[] }
export interface FileNote { bytes: number; modifiedAt: string; chunks: number; error: string | null }
export interface Manifest { indexedAt: string | null; model: string; files: Record<string, FileNote> }
export interface Found { row: ChunkRow; score: number }

const TABLE = 'chunks';
// LanceDB keeps no nulls in these columns: a document without pages stores 0.
export const NO_PAGE = 0;
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
const safe = (projectId: string) => projectId.replace(/[^\w-]/g, '_');

type Lance = typeof import('@lancedb/lancedb');
type Table = Awaited<ReturnType<Awaited<ReturnType<Lance['connect']>>['openTable']>>;

// One project's document index under ERZA's own folder: a LanceDB table and a manifest of the files it holds.
export class DocumentStore {
  private readonly config: Config;
  private readonly projectId: string;

  constructor(config: Config, projectId: string) { this.config = config; this.projectId = projectId; }

  private get dir() { return path.join(this.config.documentsDir, safe(this.projectId)); }
  private get manifestFile() { return path.join(this.dir, 'manifest.json'); }

  manifest(): Manifest {
    try { return JSON.parse(fs.readFileSync(this.manifestFile, 'utf8')) as Manifest; } catch { return { indexedAt: null, model: this.config.documentsEmbedModel, files: {} }; }
  }

  saveManifest(m: Manifest): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const temp = `${this.manifestFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(m));
    fs.renameSync(temp, this.manifestFile);
  }

  remove(): void { fs.rmSync(this.dir, { recursive: true, force: true }); }

  private async table(): Promise<Table | null> {
    if (!fs.existsSync(path.join(this.dir, `${TABLE}.lance`))) return null;
    const lance = await import('@lancedb/lancedb');
    return (await lance.connect(this.dir)).openTable(TABLE);
  }

  // Replaces every row of these files; the word index is rebuilt afterwards so it covers the new rows.
  async replace(paths: string[], rows: ChunkRow[]): Promise<void> {
    const lance = await import('@lancedb/lancedb');
    fs.mkdirSync(this.dir, { recursive: true });
    const db = await lance.connect(this.dir);
    let table = await this.table();
    if (table && paths.length) for (let i = 0; i < paths.length; i += 50) await table.delete(`path IN (${paths.slice(i, i + 50).map(quote).join(',')})`);
    if (rows.length) {
      if (table) await table.add(rows as unknown as Record<string, unknown>[]);
      else table = await db.createTable(TABLE, rows as unknown as Record<string, unknown>[]);
    }
    if (table && (await table.countRows()) > 0) {
      await table.createIndex('context', { config: lance.Index.fts({ baseTokenizer: 'ngram', ngramMinLength: this.config.documentsNgram, ngramMaxLength: this.config.documentsNgram, prefixOnly: false, asciiFolding: true, withPosition: false }), replace: true });
    }
  }

  async count(): Promise<number> { return (await (await this.table())?.countRows()) ?? 0; }

  async chunksOf(file: string): Promise<ChunkRow[]> {
    const table = await this.table();
    if (!table) return [];
    return await table.query().where(`path = ${quote(file)}`).toArray() as ChunkRow[];
  }

  async words(query: string, limit: number): Promise<Found[]> {
    const table = await this.table();
    if (!table) return [];
    const rows = await table.search(query, 'fts', 'context').limit(limit).toArray() as (ChunkRow & { _score: number })[];
    return rows.map((r) => ({ row: r, score: r._score }));
  }

  async nearest(vector: number[], limit: number): Promise<Found[]> {
    const table = await this.table();
    if (!table) return [];
    const rows = await table.vectorSearch(vector).distanceType('cosine').limit(limit).toArray() as (ChunkRow & { _distance: number })[];
    return rows.map((r) => ({ row: r, score: 1 - r._distance }));
  }

  // LanceDB's own hybrid query: the word index and the vectors, fused by reciprocal rank.
  async hybrid(query: string, vector: number[], limit: number): Promise<Found[]> {
    const table = await this.table();
    if (!table) return [];
    const lance = await import('@lancedb/lancedb');
    const rrf = await lance.rerankers.RRFReranker.create();
    const rows = await table.query().fullTextSearch(query, { columns: 'context' }).nearestTo(vector).distanceType('cosine').rerank(rrf).limit(limit).toArray() as (ChunkRow & { _relevance_score: number })[];
    return rows.map((r) => ({ row: r, score: r._relevance_score }));
  }
}
