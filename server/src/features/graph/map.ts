import type { GraphMapCard, GraphMapEdge, GraphMapFindResponse, GraphMapKind, GraphMapNode, GraphMapOverview, GraphMapResponse } from '../../../../contracts/graph-map.ts';
import type { GraphRepository } from './repository.ts';
import { foldProjects, type Unit } from './map-fold.ts';
import { linksOf, sharedLibraries, type CardUses } from './map-links.ts';
import { badgesOf, depOf, familyOf, GENERAL_FAMILY, MISSING_FAMILY, UNKNOWN_FAMILY } from './map-stacks.ts';
import { projectNode, type NodeKind } from './types.ts';

export interface MapLimits { graphMapNodes: number; graphMapShared: number; graphMapDetail: number; graphMapBadges: number; graphMapGeneric: number; graphMapLinkItems: number }
export interface MapProject { id: string; name: string; kind: 'software' | 'general'; openCount: number; lastWorked: string | null; addedAt: string; path: string; identity: string | null; missing: boolean }

const DETAIL_KINDS: readonly NodeKind[] = ['spec', 'decision', 'task', 'library', 'service', 'env', 'memory'];
const KIND_ORDER = new Map(DETAIL_KINDS.map((k, i) => [k, i]));
const LAST = [GENERAL_FAMILY, UNKNOWN_FAMILY, MISSING_FAMILY];
const kept = { projects: false, shared: false, detail: false };

// What the map keeps when there are more projects than fit: the most recent of last worked on or added.
const recent = (p: MapProject): string => (p.lastWorked && p.lastWorked > p.addedAt ? p.lastWorked : p.addedAt);
export const ranked = (projects: readonly MapProject[]): MapProject[] => [...projects].sort((a, b) => recent(b).localeCompare(recent(a)) || a.name.localeCompare(b.name));

// The map for the projects the personal space may see: independent projects grouped by stack and what truly links them, with
// one project's own nodes on demand. It only reads the graph; it never extracts.
export class GraphMapBuilder {
  private readonly repo: () => Promise<GraphRepository>;
  private readonly limits: MapLimits;

  constructor(repo: () => Promise<GraphRepository>, limits: MapLimits) { this.repo = repo; this.limits = limits; }

  async overview(projects: MapProject[]): Promise<GraphMapOverview> {
    const repo = await this.repo();
    const by = new Map(projects.map((p) => [p.id, p]));
    const members = (u: Unit) => [u.main, ...u.parts];
    const when = (u: Unit) => members(u).map((id) => recent(by.get(id)!)).sort().at(-1)!;
    const units = foldProjects(projects.map((p) => ({ id: p.id, name: p.name, path: p.path, addedAt: p.addedAt, identity: p.identity })));
    const shownUnits = units.sort((a, b) => when(b).localeCompare(when(a)) || by.get(a.main)!.name.localeCompare(by.get(b.main)!.name)).slice(0, this.limits.graphMapNodes);
    const ids = shownUnits.flatMap(members);
    const uses = ids.length ? await repo.usesOf(ids) : [];

    const cards: GraphMapCard[] = [];
    const used: CardUses[] = [];
    const family = new Map<string, string>();
    for (const u of shownUnits) {
      const mine = new Set(members(u));
      const rows = uses.filter((r) => mine.has(r.projectId));
      const deps = rows.filter((r) => r.kind === 'library').map((r) => depOf(r.id));
      const main = by.get(u.main)!;
      const fam = main.missing ? MISSING_FAMILY : familyOf(deps, main.kind === 'general');
      const lastWorked = members(u).map((id) => by.get(id)!.lastWorked).filter((w): w is string => Boolean(w)).sort().at(-1) ?? null;
      family.set(u.main, fam);
      cards.push({
        id: u.main, projectId: u.main, name: main.name, kind: main.kind, missing: main.missing, path: main.path, lastWorked, stack: badgesOf(deps, fam, this.limits.graphMapBadges),
        openCount: members(u).reduce((n, id) => n + by.get(id)!.openCount, 0),
        parts: u.parts.map((id) => ({ id, name: by.get(id)!.name, copies: u.copies.get(id)?.length ?? 0 })),
        copies: (u.copies.get(u.main) ?? []).map((id) => ({ id, name: by.get(id)!.name })),
      });
      const labels = (kind: string) => new Set(rows.filter((r) => r.kind === kind).map((r) => r.label.toLowerCase()));
      used.push({ id: u.main, libraries: new Set(rows.filter((r) => r.kind === 'library').map((r) => r.label)), services: labels('service'), envs: labels('env') });
    }

    const groups = new Map<string, GraphMapCard[]>();
    for (const c of cards) groups.set(family.get(c.id)!, [...(groups.get(family.get(c.id)!) ?? []), c]);
    const ordered = [...groups].sort(([fa, a], [fb, b]) => LAST.indexOf(fa) - LAST.indexOf(fb) || b.length - a.length || fa.localeCompare(fb)).map(([fam, list]) => ({ family: fam, cards: list }));
    const { shared, cut } = sharedLibraries(used, this.limits.graphMapShared);
    const copies = units.reduce((n, u) => n + [...u.copies.values()].reduce((m, c) => m + c.length, 0), 0);
    return {
      enabled: true, groups: ordered, links: linksOf(used, this.limits.graphMapGeneric, this.limits.graphMapLinkItems), libraries: shared,
      counts: { registered: projects.length, projects: units.length, copies, parts: units.reduce((n, u) => n + u.parts.length, 0) },
      extractedAt: await repo.lastExtracted(ids), truncated: { projects: units.length > shownUnits.length, shared: cut },
    };
  }

  async find(query: string, projects: MapProject[]): Promise<GraphMapFindResponse> {
    const q = query.trim().toLowerCase();
    const ids = ranked(projects).slice(0, this.limits.graphMapNodes).map((p) => p.id);
    if (!q || !ids.length) return { projectIds: [] };
    const repo = await this.repo();
    const hit = new Set((await repo.usesOf(ids)).filter((u) => u.label.toLowerCase().includes(q)).map((u) => u.projectId));
    for (const n of await repo.find(q, this.limits.graphMapNodes * this.limits.graphMapDetail, ids)) if (n.projectId) hit.add(n.projectId);
    return { projectIds: ids.filter((id) => hit.has(id)) };
  }

  async project(projectId: string): Promise<GraphMapResponse> {
    const repo = await this.repo();
    const around = await repo.neighbours(projectNode(projectId), this.limits.graphMapDetail * DETAIL_KINDS.length + 1, [projectId]);
    const wanted = around.filter((r) => KIND_ORDER.has(r.node.kind)).sort((a, b) => KIND_ORDER.get(a.node.kind)! - KIND_ORDER.get(b.node.kind)! || a.node.label.localeCompare(b.node.label));
    const taken = new Map<NodeKind, number>();
    const nodes: GraphMapNode[] = [];
    const edges: GraphMapEdge[] = [];
    let cut = false;
    for (const { node, edge } of wanted) {
      const n = taken.get(node.kind) ?? 0;
      if (n >= this.limits.graphMapDetail) { cut = true; continue; }
      taken.set(node.kind, n + 1);
      // A memory node is either the model's summary or a remembered entry's title; only the first is a guess.
      const kind = node.kind === 'memory' && edge.source !== 'model' ? 'remembered' : node.kind as GraphMapKind;
      nodes.push({ id: node.id, kind, label: node.label, projectId: node.projectId });
      edges.push({ src: edge.src, dst: edge.dst, kind: edge.kind, source: edge.source, uncertain: edge.source === 'model' });
    }
    return { enabled: true, nodes, edges, extractedAt: await repo.extractedAt(projectId), truncated: { ...kept, detail: cut } };
  }
}
