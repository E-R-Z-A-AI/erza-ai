import { createHash } from 'node:crypto';
import path from 'node:path';
import { redactSecrets } from '../../../shared/redact.ts';
import { textLabels } from '../../../shared/personal-labels.ts';
import { buildPack, normalised, type KnowledgePack, type LoadedPack, type PackChunk } from '../../workflows/index.ts';

export interface SourceDocument { id: string; path: string; title: string; chunks: { section: string; page: number | null; text: string; vector?: number[] }[] }
export interface PackEmbedding { modelId: string; profileId: string; minScore: number }
export interface PackLimits { maxDocuments: number; maxChunks: number; maxBytes: number; maxChars: number; ngram: number; k1: number; b: number; minScore: number }
export interface BuiltPack {
  pack: KnowledgePack;
  chunksJsonl: string;
  vectors: Buffer | null;
  ids: Map<string, string>;
  loaded: LoadedPack;
  documents: { id: string; title: string; chunks: number }[];
  scan: { secrets: string[]; personal: string[] };
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SCRIPTS: [string, RegExp][] = [['Latin', /\p{Script=Latin}/u], ['Arabic', /\p{Script=Arabic}/u]];

// A pack holds only the listed documents. Template braces in them are broken so a passage can never name a variable of the client's environment.
export function buildKnowledgePack(docs: SourceDocument[], lim: PackLimits, now: Date, embedding: PackEmbedding | null = null): BuiltPack {
  if (!docs.length) throw new Error('Pick at least one document for the knowledge pack.');
  if (docs.length > lim.maxDocuments) throw new Error(`A pack holds at most ${lim.maxDocuments} documents (ACC_DELIVERY_PACK_MAX_DOCUMENTS); ${docs.length} were picked.`);
  const ids = new Map<string, string>();
  const chunks: PackChunk[] = [];
  const documents: BuiltPack['documents'] = [];
  const info: KnowledgePack['documents'] = [];
  const scan: BuiltPack['scan'] = { secrets: [], personal: [] };
  const rows: number[][] = [];
  for (const d of docs) {
    const docId = `d${sha(d.id).slice(0, 10)}`;
    ids.set(d.id, docId);
    const title = path.basename(d.title || d.path);
    const mine = d.chunks.map((c, n): PackChunk => ({ id: `${docId}-${n}`, doc: docId, title, section: c.section, page: c.page, text: c.text.replace(/\{\{/g, '{ {') }));
    if (!mine.length) throw new Error(`The document "${title}" has no indexed text; index it first.`);
    if (mine.some((c) => redactSecrets(c.text).redacted > 0)) scan.secrets.push(title);
    if (mine.some((c) => textLabels(c.text).includes('personal'))) scan.personal.push(title);
    if (embedding) for (const c of d.chunks) { if (!c.vector?.length) throw new Error(`The document "${title}" has passages without vectors; index it again with meaning search on.`); rows.push(c.vector); }
    chunks.push(...mine);
    documents.push({ id: docId, title, chunks: mine.length });
    info.push({ id: docId, title, path: `knowledge/chunks.jsonl#${docId}`, chunks: mine.length, sha256: sha(mine.map((c) => c.text).join('\n')) });
  }
  if (chunks.length > lim.maxChunks) throw new Error(`A pack holds at most ${lim.maxChunks} passages (ACC_DELIVERY_PACK_MAX_CHUNKS); these documents make ${chunks.length}.`);
  const chunksJsonl = `${chunks.map((c) => JSON.stringify(c)).join('\n')}\n`;
  if (Buffer.byteLength(chunksJsonl) > lim.maxBytes) throw new Error(`The pack is larger than ${lim.maxBytes} bytes (ACC_DELIVERY_PACK_MAX_BYTES).`);
  const dimensions = rows[0]?.length ?? 0;
  if (rows.some((r) => r.length !== dimensions)) throw new Error('The documents were embedded with different vector sizes; index them again with one model.');
  const flat = embedding ? Float32Array.from(rows.flatMap((r) => [...normalised(r)])) : null;
  const vectors = flat ? Buffer.from(flat.buffer) : null;
  if (Buffer.byteLength(chunksJsonl) + (vectors?.length ?? 0) > lim.maxBytes) throw new Error(`The pack is larger than ${lim.maxBytes} bytes (ACC_DELIVERY_PACK_MAX_BYTES).`);
  const hash = createHash('sha256').update(chunksJsonl);
  if (vectors) hash.update(vectors);
  const all = chunks.map((c) => c.text).join(' ');
  const pack: KnowledgePack = {
    schemaVersion: 2, contentHash: hash.digest('hex'), builtAt: now.toISOString(), documents: info,
    chunking: { maxChars: lim.maxChars, ngram: lim.ngram }, lexical: { kind: 'bm25', k1: lim.k1, b: lim.b },
    embedding: embedding ? { ...embedding, dimensions } : null, minScore: lim.minScore,
    scripts: SCRIPTS.filter(([, re]) => re.test(all)).map(([name]) => name),
  };
  return { pack, chunksJsonl, vectors, ids, loaded: buildPack(pack, chunks, flat), documents, scan };
}
