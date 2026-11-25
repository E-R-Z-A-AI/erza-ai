import type { AgentImpactResponse, AgentRelatedResponse, KnowledgeEdgeKind, KnowledgeGraphResponse, KnowledgePathResponse, KnowledgeMapEdge, KnowledgeMapFind, KnowledgeMapFocus, KnowledgeMapLevel, KnowledgeMapResponse, KnowledgeSemanticState } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { readIndex } from '../readers.ts';
import type { KnowledgeSearch, SearchProject } from '../search/service.ts';
import { IndexStore } from '../search/store.ts';
import { VectorStore } from '../search/vectors.ts';
import { entities } from './entities.ts';
import { find, focus } from './focus.ts';
import { entityEdges, type Graph, mapEdges, nearestFiles, node, related, structure, view, withDegrees } from './graph.ts';
import { owns, reach } from './impact.ts';
import { ImportCollector } from './imports/index.ts';
import { fileLinks, linkTargets } from './links.ts';
import { levels, ROOT } from './parts.ts';
import { loadMap, saveMap } from './saved.ts';
import { Shapes } from './shape/shapes.ts';

interface Built { key: string; base: string; graph: Promise<Graph>; done?: Graph; refreshing?: boolean }

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));
const totals = (graph: Graph) => {
  const out: Record<KnowledgeEdgeKind, number> = { link: 0, imports: 0, meaning: 0, entity: 0 };
  for (const e of mapEdges(graph)) out[e.kind]++;
  return out;
};
const clean = (relative: string) => relative.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');

// The knowledge map, built from the index alone (no model call), once per index state and project.
export class KnowledgeMap {
  private readonly config: Config;
  private readonly search: KnowledgeSearch;
  private readonly built = new Map<string, Built>();
  private readonly levels = new WeakMap<Graph, (folder: string) => KnowledgeMapLevel>();
  private readonly shapes: Shapes;

  constructor(config: Config, search: KnowledgeSearch) {
    this.config = config;
    this.search = search;
    this.shapes = new Shapes(config, pause);
  }

  async view(project: SearchProject, limit: number): Promise<KnowledgeMapResponse> {
    const { graph, semantic } = await this.graph(project);
    return { ...view(graph, Math.min(limit, this.config.knowledgeMapNodes), this.config.knowledgeMapEdges), semantic, totalByKind: totals(graph), overview: this.levelsOf(graph)(ROOT) };
  }

  // The project's shape: groups found from the links, hubs and bridges, and where files sit in space.
  async shape(project: SearchProject, open: string[], filesToo: boolean): Promise<KnowledgeGraphResponse> {
    const { graph, semantic } = await this.graph(project);
    return { ...await this.shapes.view(graph, this.limits(), open, filesToo), semantic, totalByKind: totals(graph) };
  }

  async path(project: SearchProject, from: string, to: string, kinds: ReadonlySet<KnowledgeEdgeKind>): Promise<KnowledgePathResponse> {
    return this.shapes.path((await this.graph(project)).graph, this.limits(), clean(from), clean(to), kinds);
  }

  async level(project: SearchProject, folder: string): Promise<KnowledgeMapLevel> {
    const asked = folder.trim() === `${ROOT}/*` ? folder.trim() : clean(folder).replace(/\/+$/, '') || ROOT;
    return this.levelsOf((await this.graph(project)).graph)(asked);
  }

  async focus(project: SearchProject, relative: string): Promise<KnowledgeMapFocus> {
    return focus((await this.graph(project)).graph, clean(relative), this.config.knowledgeMapFocus, this.config.knowledgeMapFocus);
  }

  async find(project: SearchProject, query: string): Promise<KnowledgeMapFind> {
    return find((await this.graph(project)).graph, query, this.config.knowledgeMapFound);
  }

  async related(project: SearchProject, relative: string): Promise<AgentRelatedResponse> {
    const { graph, semantic } = await this.graph(project);
    const file = clean(relative);
    return { path: file, found: graph.nodes.has(file), neighbours: related(graph, file, this.config.knowledgeMapRelated), semantic };
  }

  async graphOf(project: SearchProject): Promise<Graph> { return (await this.graph(project)).graph; }

  // Read-only: who depends on a file and what it depends on, by its imports and links, and the kit scopes owning it.
  async impact(project: SearchProject, relative: string): Promise<AgentImpactResponse> {
    const { graph } = await this.graph(project);
    const file = clean(relative);
    const { out, in: back } = structure(graph);
    const dependents = reach(file, back, this.config.knowledgeImpactDepth, this.config.knowledgeImpactFiles);
    const dependencies = reach(file, out, this.config.knowledgeImpactDepth, this.config.knowledgeImpactFiles);
    const kit = readIndex(project.path, this.config.fileLimitChars);
    const scopes = kit.error ? null : kit.scopes.filter((s) => s.paths.some((p) => owns(p, file))).map(({ id, kind, dependsOn }) => ({ id, kind, dependsOn }));
    return { path: file, found: graph.nodes.has(file), dependents: dependents.files, dependencies: dependencies.files, scopes, truncated: dependents.truncated || dependencies.truncated };
  }

  private keep(projectId: string, key: string, graph: Graph): void { saveMap(this.config.dataDir, projectId, key, graph, this.config.knowledgeMapSavedBytes); }

  private levelsOf(graph: Graph): (folder: string) => KnowledgeMapLevel {
    let held = this.levels.get(graph);
    if (!held) {
      held = levels(graph, this.limits());
      this.levels.set(graph, held);
    }
    return held;
  }

  private limits() {
    return { parts: this.config.knowledgeMapParts, files: this.config.knowledgeMapNodes, links: this.config.knowledgeMapEdges, filesFirst: this.config.knowledgeMapFilesFirst };
  }

  private async graph(project: SearchProject): Promise<{ graph: Graph; semantic: KnowledgeSemanticState | null }> {
    await this.search.ready(project);
    const state = this.search.state(project.id);
    const semantic = state.semantic;
    const base = `${IndexStore.ifExists(this.config.dataDir, project.id, (store) => store.signature())}|${semantic?.service}`;
    const key = `${base}|${semantic?.vectors}`;
    let built = this.built.get(project.id);
    // While passages are still being read by meaning only meaning links grow: answer from the last graph at once
    // and rebuild one at a time in the background, instead of rebuilding on every request.
    if (built && built.key !== key && built.base === base && built.done && semantic && semantic.vectors < semantic.passages) {
      if (!built.refreshing) {
        const held = built;
        held.refreshing = true;
        this.build(project.id, semantic.vectors ? semantic.service : null)
          .then((graph) => { if (this.built.get(project.id) === held) { this.built.set(project.id, { key, base, graph: Promise.resolve(graph), done: graph }); this.keep(project.id, key, graph); } })
          .catch(() => undefined).finally(() => { held.refreshing = false; });
      }
      return { graph: built.done, semantic };
    }
    if (!built) {
      const kept = loadMap(this.config.dataDir, project.id, key, this.config.knowledgeMapSavedBytes);
      if (kept) { built = { key, base, graph: Promise.resolve(kept), done: kept }; this.built.set(project.id, built); }
    }
    if (built?.key !== key) {
      const fresh: Built = { key, base, graph: this.build(project.id, semantic?.vectors ? semantic.service : null) };
      built = fresh;
      this.built.set(project.id, fresh);
      fresh.graph.then((graph) => { fresh.done = graph; this.keep(project.id, key, graph); }, () => { if (this.built.get(project.id) === fresh) this.built.delete(project.id); });
    }
    return { graph: await built.graph, semantic };
  }

  // Read in batches with a yield between them, like the index itself, so a large project never stalls the bridge;
  // the store is opened per batch so removing the project is never blocked by a build in flight.
  private async build(projectId: string, service: string | null): Promise<Graph> {
    const read = <T>(run: (store: IndexStore) => T): T | null => IndexStore.ifExists(this.config.dataDir, projectId, run);
    const rows = read((store) => store.files()) ?? [];
    const byPath = new Map(rows.map((r) => [r.path, r]));
    const targets = linkTargets([...byPath.keys()]);
    const nodes = new Map(rows.filter((r) => r.skip === null).map((r) => [r.path, node(r)]));
    const edges: KnowledgeMapEdge[] = [];
    const found = new Map<string, Map<string, string>>();
    const imports = new ImportCollector();
    const readable = [...nodes.keys()];
    const batch = this.config.knowledgeIndexBatch;
    for (let i = 0; i < readable.length; i += batch) {
      const texts = new Map<string, string[]>();
      for (const { path, text } of read((store) => store.texts(readable.slice(i, i + batch))) ?? []) texts.set(path, [...(texts.get(path) ?? []), text]);
      for (const [file, parts] of texts) {
        const text = parts.join('\n');
        for (const to of fileLinks(file, text, targets)) {
          if (!nodes.has(to)) nodes.set(to, node(byPath.get(to)!));
          edges.push({ from: file, to, kind: 'link', weight: 1, via: [] });
        }
        found.set(file, entities(text));
        imports.add(file, byPath.get(file)!.type, text);
      }
      await pause();
    }
    const code = imports.links(readable);
    edges.push(...code.edges.map((e): KnowledgeMapEdge => ({ ...e, kind: 'imports', weight: 1, via: [] })));
    edges.push(...entityEdges(found, readable.length, this.config.knowledgeMapEntityMinIdf, this.config.knowledgeMapEntityMaxFiles));
    const means = service ? read((store) => new VectorStore(store).fileMeans(service)) : null;
    if (means && means.size > 1) {
      for (const f of means.keys()) if (!nodes.has(f)) means.delete(f);
      edges.push(...await nearestFiles(means, this.config.knowledgeMapNeighbours, this.config.knowledgeMapMinSimilarity, pause, batch));
    }
    return withDegrees(nodes, edges, code.unresolved);
  }
}
