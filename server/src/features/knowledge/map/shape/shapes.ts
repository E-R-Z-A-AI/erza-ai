import type { KnowledgeEdgeKind, KnowledgePathResponse } from '../../../../../../contracts/api.ts';
import type { Config } from '../../../../shared/config.ts';
import type { Graph } from '../graph.ts';
import { type LevelLimits, overviewParts } from '../parts.ts';
import { buildModel, type ShapeModel } from './model.ts';
import { shortestPath } from './path.ts';
import { place, type PlaceTuning, spheres } from './placement.ts';
import { type ShapeView, view } from './view.ts';

interface Held { model: Promise<ShapeModel>; placed: Map<string, Promise<Float32Array>> }

// The shape of each map graph, derived once per graph and dropped with it; placing files yields between steps.
export class Shapes {
  private readonly held = new WeakMap<Graph, Held>();
  private readonly config: Config;
  private readonly pause: () => Promise<void>;

  constructor(config: Config, pause: () => Promise<void>) {
    this.config = config;
    this.pause = pause;
  }

  // filesToo: false gives the groups alone with no file placed, as the Parts view's list of groups needs.
  async view(graph: Graph, limits: LevelLimits, open: string[], filesToo: boolean): Promise<ShapeView> {
    const held = this.of(graph, limits);
    const model = await held.model;
    const c = this.config;
    const caps = { nodes: c.knowledgeGraphNodes, edges: c.knowledgeGraphEdges, open: c.knowledgeGraphOpen };
    const sets: number[][] = !filesToo ? []
      : model.files.length <= caps.nodes ? [[...model.files.keys()]]
        : model.groups.filter((g) => open.includes(g.id)).map((g) => g.members.slice(0, caps.open).sort((a, b) => a - b));
    const placed = new Map<number, [number, number, number]>();
    for (const members of sets) {
      const key = members.length === model.files.length ? '*' : members.join(',');
      let run = held.placed.get(key);
      if (!run) { run = place(model, members, this.tuning(), this.pause); held.placed.set(key, run); }
      const at = await run;
      members.forEach((m, k) => placed.set(m, [at[k * 3], at[k * 3 + 1], at[k * 3 + 2]]));
    }
    return view(model, placed, spheres(model, this.tuning().forces, placed), caps);
  }

  async path(graph: Graph, limits: LevelLimits, from: string, to: string, kinds: ReadonlySet<KnowledgeEdgeKind>): Promise<KnowledgePathResponse> {
    return shortestPath(await this.of(graph, limits).model, from, to, kinds);
  }

  private tuning(): PlaceTuning {
    return { forces: this.config.knowledgeGraphLayout, weights: this.config.knowledgeGraphWeights };
  }

  private of(graph: Graph, limits: LevelLimits): Held {
    const known = this.held.get(graph);
    if (known) return known;
    const c = this.config;
    const model = buildModel(graph, overviewParts(graph, limits), {
      hubs: c.knowledgeGraphHubs, bridges: c.knowledgeGraphBridges, bridgeSources: c.knowledgeGraphBridgeSources,
      minGroup: c.knowledgeGraphMinGroup, resolution: c.knowledgeGraphResolution, weights: c.knowledgeGraphWeights,
    }, this.pause);
    const held = { model, placed: new Map() };
    this.held.set(graph, held);
    model.catch(() => this.held.delete(graph));
    return held;
  }
}
