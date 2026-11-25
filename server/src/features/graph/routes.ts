import { Hono, type Context } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { reachOf, type ProjectRegistry } from '../projects/index.ts';
import { GraphReader, NodeMissing, NodeOutOfView } from './read.ts';
import type { GraphService } from './service.ts';
import { EDGE_KINDS, NODE_KINDS, PERSONAL_SPACE, type EdgeKind, type NodeKind } from './types.ts';

export interface GraphToolDeps {
  config: Config;
  registry: ProjectRegistry;
  graph: GraphService;
  // The projects the personal space may see, newest work first.
  listed: () => { id: string; name: string }[];
}

function word<T extends string>(raw: unknown, allowed: readonly T[], what: string): T | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) throw new HttpError(`${what} must be one of ${allowed.join(', ')}.`);
  return raw as T;
}

function text(raw: unknown, what: string, max: number): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) throw new HttpError(`${what} is required.`);
  if (value.length > max) throw new HttpError(`${what} is longer than ${max} characters.`);
  return value;
}

// The scope comes from the session's project, never from the request: a project session reads its own nodes and the
// shared ones, the personal space every project it may see and its own memory. Nothing here waits on an extraction.
export function graphToolRoutes({ config, registry, graph, listed }: GraphToolDeps): Hono {
  const app = new Hono();
  const reader = new GraphReader(() => graph.repository(), config);
  const base = '/api/projects/:id/tools';

  const session = (c: Context) => {
    if (!config.graph) throw new HttpError('The personal graph is off in ERZA (ACC_GRAPH).', 503);
    const project = registry.known(c.req.param('id'));
    const reach = reachOf(project, listed, () => false);
    return { own: reach.own, scope: reach.own === null ? [...reach.projects, PERSONAL_SPACE] : reach.projects };
  };
  const answer = async (c: Context, work: () => Promise<string>) => {
    try { return c.json({ text: await work() }); } catch (e) {
      if (e instanceof NodeOutOfView) throw new HttpError(e.message, 403);
      if (e instanceof NodeMissing) throw new HttpError(e.message, 404);
      throw e;
    }
  };

  app.post(`${base}/graph-overview`, (c) => { const s = session(c); return answer(c, () => reader.overview(s.own, s.scope, listed())); });

  app.post(`${base}/graph-find`, async (c) => {
    const s = session(c);
    const b = await readBody(c);
    const query = text(b.query, 'query', config.projectFieldChars);
    const kind = word<NodeKind>(b.kind, NODE_KINDS, 'kind');
    return answer(c, () => reader.find(query, s.scope, kind));
  });

  app.post(`${base}/graph-neighbours`, async (c) => {
    const s = session(c);
    const b = await readBody(c);
    const id = text(b.id, 'id', config.projectFieldChars);
    const kind = word<EdgeKind>(b.kind, EDGE_KINDS, 'kind');
    return answer(c, () => reader.neighbours(id, s.scope, kind));
  });

  app.post(`${base}/graph-path`, async (c) => {
    const s = session(c);
    const b = await readBody(c);
    const from = text(b.from, 'from', config.projectFieldChars);
    const to = text(b.to, 'to', config.projectFieldChars);
    return answer(c, () => reader.path(from, to, s.scope));
  });

  return app;
}
