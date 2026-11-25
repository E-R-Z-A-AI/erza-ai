import type { KnowledgeEdgeKind, KnowledgeMapLevel, KnowledgeMapLink, KnowledgeMapNode, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import { type Graph, mapEdges, VIA_SHOWN } from './graph.ts';

export interface Folder { path: string; own: KnowledgeMapNode[]; children: string[]; files: number; bytes: number }
export type Tree = Map<string, Folder>;
export interface Item { path: string; own: boolean }
// filesFirst: a folder holding no more files than this shows them all, grouped by sub-folder, instead of its parts.
export interface LevelLimits { parts: number; files: number; links: number; filesFirst: number }
// A file's place in a level: a part key or its own path; null when inside but not shown, undefined when outside.
type Member = (node: KnowledgeMapNode) => string | null | undefined;
interface Layout { path: string; items: Item[]; direct: KnowledgeMapNode[]; shown: KnowledgeMapNode[]; member: Member }

export const ROOT = '.';
const parent = (folder: string) => (folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : ROOT);
export const keyOf = (item: Item) => (item.own ? `${item.path}/*` : item.path);
const DIRECTED: Record<KnowledgeEdgeKind, boolean> = { link: true, imports: true, meaning: false, entity: false };

export function tree(nodes: Iterable<KnowledgeMapNode>): Tree {
  const folders: Tree = new Map();
  const at = (path: string): Folder => {
    let folder = folders.get(path);
    if (folder) return folder;
    folder = { path, own: [], children: [], files: 0, bytes: 0 };
    folders.set(path, folder);
    if (path !== ROOT) at(parent(path)).children.push(path);
    return folder;
  };
  at(ROOT);
  for (const n of nodes) {
    at(n.folder).own.push(n);
    for (let f = n.folder; ; f = parent(f)) {
      const folder = folders.get(f)!;
      folder.files++;
      folder.bytes += n.bytes;
      if (f === ROOT) break;
    }
  }
  for (const folder of folders.values()) folder.children.sort();
  return folders;
}

// A folder holding nothing but one sub-folder is not a part of its own: "server" with only "src" in it shows as "server/src".
function descend(t: Tree, path: string): string {
  let folder = t.get(path)!;
  while (!folder.own.length && folder.children.length === 1) folder = t.get(folder.children[0])!;
  return folder.path;
}

const childrenOf = (t: Tree, folder: Folder): Item[] => [
  ...folder.children.map((c) => ({ path: descend(t, c), own: false })),
  ...(folder.own.length ? [{ path: folder.path, own: true }] : []),
];

const filesOf = (t: Tree, item: Item) => (item.own ? t.get(item.path)!.own.length : t.get(item.path)!.files);

// The depth follows the tree's shape: the largest part is split into its sub-folders while it holds more than an even
// share of the files and the split keeps the level within the part budget. groupOwn makes the folder's own files a part.
export function partition(t: Tree, path: string, limit: number, groupOwn: boolean): Item[] {
  const top = t.get(path)!;
  // About as many parts as files in each, so forty files read as a handful of parts, not forty folders of one.
  const max = Math.min(limit, Math.max(2, Math.ceil(Math.sqrt(top.files))));
  const share = top.files / max;
  let items = childrenOf(t, top).filter((i) => groupOwn || !i.own);
  for (;;) {
    const split = items
      .filter((i) => !i.own && t.get(i.path)!.children.length > 0 && t.get(i.path)!.files > share)
      .sort((a, b) => filesOf(t, b) - filesOf(t, a) || a.path.localeCompare(b.path))
      .find((i) => items.length - 1 + childrenOf(t, t.get(i.path)!).length <= max);
    if (!split) return items.sort((a, b) => filesOf(t, b) - filesOf(t, a) || keyOf(a).localeCompare(keyOf(b)));
    items = items.flatMap((i) => (i === split ? childrenOf(t, t.get(i.path)!) : [i]));
  }
}

// ownOnly: the files directly in the folder and nothing under them, as an opened "own files" part shows.
function layout(t: Tree, path: string, limits: LevelLimits, ownOnly = false): Layout {
  const top = t.get(path)!;
  const root = path === ROOT && !ownOnly;
  const all = !ownOnly && top.files <= limits.filesFirst;
  let items = ownOnly || all ? [] : partition(t, path, limits.parts, root);
  let direct = all ? [...t.values()].filter((f) => f.path === path || root || f.path.startsWith(`${path}/`)).flatMap((f) => f.own) : root ? [] : top.own;
  if (root && items.length === 1 && items[0].own) { items = []; direct = top.own; }
  const shown = [...direct].sort((a, b) => b.degree - a.degree || a.path.localeCompare(b.path)).slice(0, limits.files);
  const visible = new Set(shown.map((n) => n.path));
  const folders = new Map(items.filter((i) => !i.own).map((i) => [i.path, keyOf(i)]));
  const owners = new Map(items.filter((i) => i.own).map((i) => [i.path, keyOf(i)]));
  const member: Member = (node) => {
    if (ownOnly ? node.folder !== path : !root && node.folder !== path && !node.folder.startsWith(`${path}/`)) return undefined;
    if (visible.has(node.path)) return node.path;
    if (all) return null;
    const own = owners.get(node.folder);
    if (own) return own;
    for (let f = node.folder; ; f = parent(f)) {
      const key = folders.get(f);
      if (key) return key;
      if (f === path || f === ROOT) return null;
    }
  };
  return { path: ownOnly ? `${path}/*` : path, items, direct, shown, member };
}

const subFolders = (t: Tree, path: string): number => t.get(path)!.children.reduce((sum, c) => sum + 1 + subFolders(t, c), 0);

function add(into: Map<string, KnowledgeMapLink>, kind: KnowledgeEdgeKind, a: string, b: string, via: string[]) {
  const [from, to] = DIRECTED[kind] || a < b ? [a, b] : [b, a];
  const key = `${kind}\0${from}\0${to}`;
  const link = into.get(key) ?? { from, to, kind, count: 0, via: [] };
  link.count++;
  for (const v of via) if (link.via.length < VIA_SHOWN && !link.via.includes(v)) link.via.push(v);
  into.set(key, link);
}

const strongest = (links: Map<string, KnowledgeMapLink>, limit: number) => [...links.values()]
  .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to)).slice(0, limit);

function build(graph: Graph, t: Tree, at: Layout, overview: Member, limits: LevelLimits): KnowledgeMapLevel {
  const parts = new Map<string, KnowledgeMapPart>(at.items.map((i) => {
    const folder = t.get(i.path)!;
    return [keyOf(i), {
      key: keyOf(i), path: i.path, own: i.own,
      files: i.own ? folder.own.length : folder.files,
      bytes: i.own ? folder.own.reduce((sum, n) => sum + n.bytes, 0) : folder.bytes,
      types: {}, folders: i.own ? 0 : subFolders(t, i.path), inner: 0,
    }];
  }));
  for (const n of graph.nodes.values()) {
    const part = parts.get(at.member(n) ?? '');
    if (part) part.types[n.type] = (part.types[n.type] ?? 0) + 1;
  }
  const links = new Map<string, KnowledgeMapLink>();
  const outside = new Map<string, KnowledgeMapLink>();
  for (const e of mapEdges(graph)) {
    const a = graph.nodes.get(e.from);
    const b = graph.nodes.get(e.to);
    if (!a || !b) continue;
    const ma = at.member(a);
    const mb = at.member(b);
    if (ma === null || mb === null || (ma === undefined && mb === undefined)) continue;
    if (ma !== undefined && mb !== undefined) {
      if (ma !== mb) add(links, e.kind, ma, mb, e.via);
      else if (parts.has(ma)) parts.get(ma)!.inner++;
      continue;
    }
    const far = overview(ma === undefined ? a : b);
    if (!far) continue;
    if (ma === undefined) add(outside, e.kind, far, mb!, e.via); else add(outside, e.kind, ma, far, e.via);
  }
  return {
    path: at.path, totalFiles: at.path.endsWith('/*') ? at.direct.length : t.get(at.path)!.files, parts: [...parts.values()], files: at.shown, directFiles: at.direct.length,
    links: strongest(links, limits.links), outside: strongest(outside, limits.links),
  };
}

const EMPTY = (path: string): KnowledgeMapLevel => ({ path, totalFiles: 0, parts: [], files: [], directFiles: 0, links: [], outside: [] });

function overviewOf(graph: Graph, limits: LevelLimits) {
  const degree = new Map<string, number>();
  for (const e of mapEdges(graph)) for (const end of [e.from, e.to]) degree.set(end, (degree.get(end) ?? 0) + 1);
  const t = tree([...graph.nodes.values()].map((n) => ({ ...n, degree: degree.get(n.path) ?? 0 })));
  return { t, overview: layout(t, ROOT, limits) };
}

// Which overview part holds each file; where the overview shows files rather than parts, their folder stands in.
export function overviewParts(graph: Graph, limits: LevelLimits): { partOf: Map<string, string>; parts: { key: string; label: string; files: number }[] } {
  const { t, overview } = overviewOf(graph, limits);
  const parts = new Map(overview.items.map((i) => [keyOf(i), { key: keyOf(i), label: i.own ? (i.path === ROOT ? 'Top-level files' : `${i.path}, its own files`) : i.path, files: filesOf(t, i) }]));
  const partOf = new Map<string, string>();
  for (const node of graph.nodes.values()) {
    const key = overview.member(node);
    if (key && parts.has(key)) { partOf.set(node.path, key); continue; }
    const folder = parts.get(node.folder) ?? { key: node.folder, label: node.folder === ROOT ? 'Top-level files' : node.folder, files: 0 };
    if (!parts.has(folder.key)) parts.set(folder.key, folder);
    folder.files++;
    partOf.set(node.path, folder.key);
  }
  return { partOf, parts: [...parts.values()].sort((a, b) => b.files - a.files || a.key.localeCompare(b.key)) };
}

// The project as parts, and any folder of it opened, with the connections between what each shows counted.
export function levels(graph: Graph, limits: LevelLimits): (path: string) => KnowledgeMapLevel {
  const { t, overview } = overviewOf(graph, limits);
  return (path) => {
    const ownOnly = path.endsWith('/*');
    const folder = ownOnly ? path.slice(0, -2) : path;
    if (!t.has(folder)) return EMPTY(path);
    return build(graph, t, path === ROOT ? overview : layout(t, folder, limits, ownOnly), overview.member, limits);
  };
}
