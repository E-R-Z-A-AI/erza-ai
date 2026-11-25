import { louvain, type WeightedEdge } from './louvain.ts';

export interface GroupsFound { lists: number[][]; loose: number[] }

// Each community split into its connected pieces (Louvain can join files that only reach each other through another group);
// pieces smaller than minGroup, and files with no link, are set apart as loose. Largest first, then by first file.
export function splitPieces(n: number, edges: WeightedEdge[], community: Int32Array, minGroup: number): GroupsFound {
  const near: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) if (community[e.a] === community[e.b]) { near[e.a].push(e.b); near[e.b].push(e.a); }
  const seen = new Uint8Array(n);
  const lists: number[][] = [];
  const loose: number[] = [];
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    const piece = [start];
    seen[start] = 1;
    for (let k = 0; k < piece.length; k++) for (const j of near[piece[k]]) if (!seen[j]) { seen[j] = 1; piece.push(j); }
    piece.sort((a, b) => a - b);
    if (piece.length < minGroup) loose.push(...piece); else lists.push(piece);
  }
  lists.sort((a, b) => b.length - a.length || a[0] - b[0]);
  return { lists, loose: loose.sort((a, b) => a - b) };
}

export async function findGroups(n: number, edges: WeightedEdge[], opts: { resolution: number; minGroup: number; pause: () => Promise<void> }): Promise<GroupsFound> {
  return splitPieces(n, edges, await louvain(n, edges, { resolution: opts.resolution, pause: opts.pause }), opts.minGroup);
}
