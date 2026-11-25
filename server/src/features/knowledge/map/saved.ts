import fs from 'node:fs';
import path from 'node:path';
import type { KnowledgeMapEdge, KnowledgeMapNode } from '../../../../../contracts/api.ts';
import { writeAtomic } from '../../../shared/atomic-write.ts';
import type { Graph } from './graph.ts';

interface Saved { key: string; nodes: KnowledgeMapNode[]; edges: KnowledgeMapEdge[]; unresolvedImports: number }

export const savedMapFile = (dataDir: string, projectId: string) => path.join(dataDir, 'knowledge', `${projectId.replace(/[^\w-]/g, '_')}.map.json`);

export function saveMap(dataDir: string, projectId: string, key: string, graph: Graph, maxBytes: number): void {
  try {
    const text = JSON.stringify({ key, nodes: [...graph.nodes.values()], edges: graph.edges, unresolvedImports: graph.unresolvedImports } satisfies Saved);
    const file = savedMapFile(dataDir, projectId);
    if (Buffer.byteLength(text) > maxBytes) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, text);
  } catch { /* a map that cannot be saved is rebuilt next start */ }
}

export function loadMap(dataDir: string, projectId: string, key: string, maxBytes: number): Graph | null {
  try {
    const file = savedMapFile(dataDir, projectId);
    if (fs.statSync(file).size > maxBytes) return null;
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Saved;
    if (saved.key !== key || !Array.isArray(saved.nodes) || !Array.isArray(saved.edges)) return null;
    return { nodes: new Map(saved.nodes.map((n) => [n.path, n])), edges: saved.edges, unresolvedImports: saved.unresolvedImports };
  } catch { return null; }
}
