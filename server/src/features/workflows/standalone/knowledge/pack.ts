import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Bm25Index, type PackChunk } from './bm25.ts';

export interface KnowledgePack {
  schemaVersion: 2;
  contentHash: string;
  builtAt: string;
  documents: { id: string; title: string; path: string; chunks: number; sha256: string }[];
  chunking: { maxChars: number; ngram: number };
  lexical: { kind: 'bm25'; k1: number; b: number };
  // profileId names the closure profile that embeds a question; minScore is the least cosine similarity a passage needs.
  embedding: { modelId: string; dimensions: number; profileId: string; minScore: number } | null;
  minScore: number;
  scripts: string[];
}

export const PACK_DOCUMENT_SOURCE = 'pack';
export const VECTORS_FILE = 'vectors.f32';

export interface PackHit { chunk: PackChunk; score: number }
export interface LoadedPack {
  pack: KnowledgePack; chunks: Map<string, PackChunk>; index: Bm25Index;
  search(query: string, limit: number): PackHit[];
  // Cosine similarity against every stored row; the query must already be normalised.
  nearest(query: Float32Array, limit: number): PackHit[];
}

export class EmbeddingMismatch extends Error {}

export function normalised(v: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
  const norm = Math.sqrt(sum) || 1;
  return Float32Array.from(v, (x) => x / norm);
}

export function buildPack(pack: KnowledgePack, chunks: PackChunk[], vectors: Float32Array | null = null): LoadedPack {
  const byId = new Map(chunks.map((c) => [c.id, c]));
  const index = new Bm25Index(chunks, { k1: pack.lexical.k1, b: pack.lexical.b, ngram: pack.chunking.ngram });
  const dims = pack.embedding?.dimensions ?? 0;
  const nearest = (q: Float32Array, limit: number): PackHit[] => {
    if (!vectors || q.length !== dims) return [];
    const scored = chunks.map((chunk, row) => { let dot = 0; for (let i = 0; i < dims; i++) dot += q[i]! * vectors[row * dims + i]!; return { chunk, score: Number(dot.toFixed(6)) }; });
    return scored.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id)).slice(0, limit);
  };
  return { pack, chunks: byId, index, search: (query, limit) => index.search(query, limit).map((s) => ({ chunk: byId.get(s.id)!, score: s.score })), nearest };
}

// chunks.jsonl is read line by line; a changed byte of it or of the vectors changes the hash and refuses the pack.
export function loadPack(root: string): LoadedPack | null {
  const manifest = path.join(root, 'knowledge', 'pack.json');
  if (!fs.existsSync(manifest)) return null;
  const pack = JSON.parse(fs.readFileSync(manifest, 'utf8')) as KnowledgePack;
  if (pack.schemaVersion !== 2) throw new Error('knowledge/pack.json is not a pack format this runner reads.');
  const raw = fs.readFileSync(path.join(root, 'knowledge', 'chunks.jsonl'), 'utf8');
  const bytes = pack.embedding ? fs.readFileSync(path.join(root, 'knowledge', VECTORS_FILE)) : null;
  const hash = createHash('sha256').update(raw);
  if (bytes) hash.update(bytes);
  if (hash.digest('hex') !== pack.contentHash) throw new Error('knowledge/chunks.jsonl does not match the hash in pack.json.');
  const chunks = raw.split('\n').filter(Boolean).map((line) => JSON.parse(line) as PackChunk);
  let vectors: Float32Array | null = null;
  if (bytes && pack.embedding) {
    const { dimensions } = pack.embedding;
    if (!Number.isInteger(dimensions) || dimensions < 1 || bytes.length !== chunks.length * dimensions * 4) throw new EmbeddingMismatch(`knowledge/${VECTORS_FILE} does not hold ${chunks.length} rows of ${dimensions} dimensions.`);
    vectors = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  }
  return buildPack(pack, chunks, vectors);
}

// The question is embedded by the profile the pack names; any other model would compare against rows it did not make.
export function embeddingProblem(pack: KnowledgePack, profile: { model: string | null; baseUrl: string | null } | null): string | null {
  if (!pack.embedding) return null;
  if (!profile?.baseUrl) return `The knowledge pack needs the embedding profile "${pack.embedding.profileId}" with an endpoint.`;
  if (profile.model !== pack.embedding.modelId) return `The embedding profile serves "${profile.model}", but the pack was embedded with "${pack.embedding.modelId}".`;
  return null;
}
