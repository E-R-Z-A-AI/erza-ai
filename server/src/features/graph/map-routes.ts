import fs from 'node:fs';
import { Hono } from 'hono';
import type { GraphMapOverview, GraphMapResponse } from '../../../../contracts/graph-map.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { readGitIdentity, type ProjectRegistry } from '../projects/index.ts';
import { GraphMapBuilder, type MapProject } from './map.ts';
import type { GraphService } from './service.ts';

export interface GraphMapDeps {
  config: Config;
  registry: ProjectRegistry;
  graph: GraphService;
  // The projects the personal space may see: every one not excluded from memory.
  visible: () => Omit<MapProject, 'identity' | 'missing'>[];
}

const off: GraphMapResponse = { enabled: false, nodes: [], edges: [], extractedAt: null, truncated: { projects: false, shared: false, detail: false } };
const offOverview: GraphMapOverview = { enabled: false, groups: [], links: [], libraries: [], counts: { registered: 0, projects: 0, copies: 0, parts: 0 }, extractedAt: null, truncated: { projects: false, shared: false } };

export function graphMapRoutes({ config, registry, graph, visible }: GraphMapDeps): Hono {
  const app = new Hono();
  const builder = new GraphMapBuilder(() => graph.repository(), config);
  const withIdentity = (): Promise<MapProject[]> => Promise.all(visible().map(async (p) => {
    const missing = !fs.existsSync(p.path);
    const id = missing ? null : await readGitIdentity(config, p.path);
    return { ...p, missing, identity: id?.rootCommit ? `root:${id.rootCommit}` : id?.remote ? `remote:${id.remote}` : null };
  }));

  app.get('/api/graph/map', async (c) => c.json(config.graph ? await builder.overview(await withIdentity()) : offOverview));

  app.get('/api/graph/map/find', async (c) => c.json(config.graph ? await builder.find(c.req.query('q') ?? '', visible().map((p) => ({ ...p, identity: null, missing: false }))) : { projectIds: [] }));

  app.get('/api/graph/map/project/:id', async (c) => {
    const project = registry.known(c.req.param('id'));
    if (!config.graph) return c.json(off);
    if (!visible().some((p) => p.id === project.id)) throw new HttpError('That project is left out of what the personal space may see.', 403);
    return c.json(await builder.project(project.id));
  });

  return app;
}
