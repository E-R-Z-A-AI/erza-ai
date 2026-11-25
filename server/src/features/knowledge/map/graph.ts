import path from 'node:path';
import type { KnowledgeEdgeKind, KnowledgeMapEdge, KnowledgeMapNode } from '../../../../../contracts/api.ts';

export interface Graph { nodes: Map<string, KnowledgeMapNode>; edges: KnowledgeMapEdge[]; unresolvedImports: number }
export interface Neighbour extends KnowledgeMapEdge { path: string }

const ORDER: Record<KnowledgeEdgeKind, number> = { link: 0, imports: 1, meaning: 2, entity: 3 };
const strongest = (a: KnowledgeMapEdge, b: KnowledgeMapEdge) => ORDER[a.kind] - ORDER[b.kind] || b.weight - a.weight;
export const VIA_SHOWN = 3;

export const node = (file: { path: string; type: string; bytes: number }): KnowledgeMapNode => ({ path: file.path, type: file.type, bytes: Math.max(0, file.bytes), folder: path.posix.dirname(file.path), degree: 0 });

// Each file's k most similar files; a pair found from both ends is one undirected edge.
export async function nearestFiles(means: Map<string, Float32Array>, k: number, minSimilarity: number, pause: () => Promise<void>, every: number): Promise<KnowledgeMapEdge[]> {
  const files = [...means.keys()];
  const vectors = files.map((f) => means.get(f)!);
  const pairs = new Map<string, KnowledgeMapEdge>();
  for (let i = 0; i < files.length; i++) {
    const top: { j: number; score: number }[] = [];
    for (let j = 0; j < files.length; j++) {
      if (j === i || vectors[j].length !== vectors[i].length) continue;
      let score = 0;
      for (let d = 0; d < vectors[i].length; d++) score += vectors[i][d] * vectors[j][d];
      if (score < minSimilarity || (top.length >= k && score <= top[top.length - 1].score)) continue;
      const at = top.findIndex((t) => t.score < score);
      top.splice(at === -1 ? top.length : at, 0, { j, score });
      if (top.length > k) top.pop();
    }
    for (const { j, score } of top) {
      const [from, to] = files[i] < files[j] ? [files[i], files[j]] : [files[j], files[i]];
      pairs.set(`${from}\0${to}`, { from, to, kind: 'meaning', weight: Math.round(score * 1000) / 1000, via: [] });
    }
    if ((i + 1) % every === 0) await pause();
  }
  return [...pairs.values()];
}

// Files sharing an entity that few files hold; the weight adds up the rarity (idf) of every entity they share.
export function entityEdges(found: Map<string, Map<string, string>>, totalFiles: number, minIdf: number, maxFiles: number): KnowledgeMapEdge[] {
  const holders = new Map<string, { label: string; files: string[] }>();
  for (const [file, keys] of found) {
    for (const [key, label] of keys) {
      const entry = holders.get(key);
      if (entry) entry.files.push(file); else holders.set(key, { label, files: [file] });
    }
  }
  const pairs = new Map<string, { from: string; to: string; weight: number; via: { label: string; idf: number }[] }>();
  for (const { label, files } of holders.values()) {
    const idf = Math.log(totalFiles / files.length);
    if (files.length < 2 || files.length > maxFiles || idf < minIdf) continue;
    files.sort();
    for (let a = 0; a < files.length; a++) {
      for (let b = a + 1; b < files.length; b++) {
        const key = `${files[a]}\0${files[b]}`;
        const pair = pairs.get(key) ?? { from: files[a], to: files[b], weight: 0, via: [] };
        pair.weight += idf;
        pair.via.push({ label, idf });
        pairs.set(key, pair);
      }
    }
  }
  return [...pairs.values()].map((p) => ({
    from: p.from, to: p.to, kind: 'entity', weight: Math.round(p.weight * 1000) / 1000,
    via: p.via.sort((x, y) => y.idf - x.idf).slice(0, VIA_SHOWN).map((v) => v.label),
  }));
}

export function withDegrees(nodes: Map<string, KnowledgeMapNode>, edges: KnowledgeMapEdge[], unresolvedImports: number): Graph {
  for (const n of nodes.values()) n.degree = 0;
  for (const e of edges) { nodes.get(e.from)!.degree++; nodes.get(e.to)!.degree++; }
  return { nodes, edges: edges.sort(strongest), unresolvedImports };
}

// The most connected files first, and only the edges between files shown.
export function view(graph: Graph, nodeLimit: number, edgeLimit: number) {
  const nodes = [...graph.nodes.values()].sort((a, b) => b.degree - a.degree || a.path.localeCompare(b.path)).slice(0, nodeLimit);
  const shown = new Set(nodes.map((n) => n.path));
  const edges = graph.edges.filter((e) => shown.has(e.from) && shown.has(e.to)).slice(0, edgeLimit);
  return { nodes, edges, totalNodes: graph.nodes.size, totalEdges: graph.edges.length, unresolvedImports: graph.unresolvedImports };
}

export function related(graph: Graph, file: string, limit: number): Neighbour[] {
  return graph.edges.filter((e) => e.from === file || e.to === file).slice(0, limit).map((e) => ({ ...e, path: e.from === file ? e.to : e.from }));
}

export interface Step { path: string; kind: 'imports' | 'link' }
export interface Structure { out: Map<string, Step[]>; in: Map<string, Step[]> }
const structures = new WeakMap<Graph, Structure>();

// The directed edges a file's code or text states itself (imports and links), both ways; meaning and entity edges are guesses.
export function structure(graph: Graph): Structure {
  let held = structures.get(graph);
  if (held) return held;
  held = { out: new Map(), in: new Map() };
  for (const e of graph.edges) {
    if (e.kind !== 'imports' && e.kind !== 'link') continue;
    held.out.set(e.from, [...(held.out.get(e.from) ?? []), { path: e.to, kind: e.kind }]);
    held.in.set(e.to, [...(held.in.get(e.to) ?? []), { path: e.from, kind: e.kind }]);
  }
  structures.set(graph, held);
  return held;
}

const distinct = new WeakMap<Graph, KnowledgeMapEdge[]>();

// A code import names the file's path, so it also reads as a mention; the map counts the pair once, as a use.
export function mapEdges(graph: Graph): KnowledgeMapEdge[] {
  let held = distinct.get(graph);
  if (held) return held;
  const uses = new Set(graph.edges.filter((e) => e.kind === 'imports').map((e) => `${e.from}\0${e.to}`));
  held = graph.edges.filter((e) => e.kind !== 'link' || !uses.has(`${e.from}\0${e.to}`));
  distinct.set(graph, held);
  return held;
}
