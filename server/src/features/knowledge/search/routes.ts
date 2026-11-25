import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { KnowledgeEdgeKind, KnowledgeGraphResponse, KnowledgeMapFind, KnowledgePathResponse, KnowledgeMapFocus, KnowledgeMapLevel, KnowledgeMapProgress, KnowledgeMapResponse, KnowledgeStrategyState } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { HttpError } from '../../../shared/http.ts';
import type { ArtifactIndex, SessionActivity } from '../../artifacts/index.ts';
import type { ProjectRegistry } from '../../projects/index.ts';
import { KnowledgeMap } from '../map/service.ts';
import { KnowledgeRetrieval } from '../retrieval/service.ts';
import { KnowledgeSearch, type SearchModels } from './service.ts';
import { IndexStore, indexFile } from './store.ts';

export function forgetKnowledgeIndex(dataDir: string, projectId: string): void { IndexStore.remove(dataDir, projectId); }

// Indexes are caches: one whose project is gone (removed while the bridge was down, or by hand) is deleted.
export function forgetRemovedIndexes(dataDir: string, projectIds: string[]): number {
  const kept = new Set(projectIds.map((id) => path.basename(indexFile(dataDir, id))));
  const dir = path.dirname(indexFile(dataDir, 'x'));
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.sqlite') && !kept.has(n)); } catch { return 0; }
  for (const n of names) IndexStore.remove(dataDir, n.slice(0, -'.sqlite'.length));
  return names.length;
}

export interface KnowledgeSearchDeps {
  config: Config;
  registry: ProjectRegistry;
  artifacts: ArtifactIndex;
  // Supplied by the composition root, so this feature does not reach into sessions.
  sessionActivity: (projectId: string) => SessionActivity[];
  // Left out, search reads words only: no embeddings, OCR or transcription.
  models?: SearchModels;
  // One handle per bridge, so the screen and ERZA tools never run two syncs or embedding jobs on one project.
  search?: KnowledgeSearch;
  map?: KnowledgeMap;
  retrieval?: KnowledgeRetrieval;
}

const NO_MODELS: SearchModels = { embeddings: () => null, ocr: () => null, transcriber: () => null };

export function knowledgeSearchRoutes({ config, registry, artifacts, sessionActivity, models = NO_MODELS, search = new KnowledgeSearch(config, artifacts, models), map = new KnowledgeMap(config, search), retrieval = new KnowledgeRetrieval(config, search, map) }: KnowledgeSearchDeps): Hono {
  const app = new Hono();
  const limitOf = (raw: string | undefined, fallback: number) => {
    const limit = raw === undefined || raw === '' ? fallback : Number(raw);
    if (!Number.isInteger(limit) || limit < 1) throw new HttpError('limit must be a positive whole number.');
    return Math.min(limit, fallback);
  };

  app.get('/api/projects/:id/knowledge/search', async (c) => {
    const p = registry.require(c.req.param('id'));
    const q = (c.req.query('q') ?? '').trim();
    if (!q) throw new HttpError('Type something to search for.');
    return c.json(await retrieval.ask(p, q, limitOf(c.req.query('limit'), config.knowledgeSearchLimit), sessionActivity(p.id)));
  });

  app.get('/api/projects/:id/knowledge/map', async (c) => {
    const p = registry.require(c.req.param('id'));
    return c.json(await map.view(p, limitOf(c.req.query('limit'), config.knowledgeMapNodes)) satisfies KnowledgeMapResponse);
  });

  app.get('/api/projects/:id/knowledge/map/progress', (c) => c.json({ indexing: search.progress(registry.require(c.req.param('id')).id) } satisfies KnowledgeMapProgress));

  app.get('/api/projects/:id/knowledge/map/part', async (c) => c.json(await map.level(registry.require(c.req.param('id')), c.req.query('path') ?? '.') satisfies KnowledgeMapLevel));

  app.get('/api/projects/:id/knowledge/map/file', async (c) => {
    const p = registry.require(c.req.param('id'));
    const file = (c.req.query('path') ?? '').trim();
    if (!file) throw new HttpError('Name the file to show.');
    return c.json(await map.focus(p, file) satisfies KnowledgeMapFocus);
  });

  app.get('/api/projects/:id/knowledge/map/graph', async (c) => {
    const open = (c.req.query('open') ?? '').split(',').map((g) => g.trim()).filter(Boolean);
    return c.json(await map.shape(registry.require(c.req.param('id')), open, c.req.query('view') !== 'groups') satisfies KnowledgeGraphResponse);
  });

  app.get('/api/projects/:id/knowledge/map/path', async (c) => {
    const p = registry.require(c.req.param('id'));
    const from = (c.req.query('from') ?? '').trim();
    const to = (c.req.query('to') ?? '').trim();
    if (!from || !to) throw new HttpError('Name the two files to connect.');
    const kinds = (c.req.query('kinds') ?? 'imports,link,meaning,entity').split(',').filter((k): k is KnowledgeEdgeKind => ['imports', 'link', 'meaning', 'entity'].includes(k));
    return c.json(await map.path(p, from, to, new Set(kinds)) satisfies KnowledgePathResponse);
  });

  app.get('/api/projects/:id/knowledge/map/find', async (c) => {
    const p = registry.require(c.req.param('id'));
    const q = (c.req.query('q') ?? '').trim();
    if (!q) throw new HttpError('Type part of a file name or path to find.');
    return c.json(await map.find(p, q) satisfies KnowledgeMapFind);
  });

  app.get('/api/projects/:id/knowledge/strategy', (c) => {
    const p = registry.require(c.req.param('id'));
    return c.json({ strategy: p.retrieval ?? config.knowledgeStrategy, chosen: p.retrieval ?? null, default: config.knowledgeStrategy } satisfies KnowledgeStrategyState);
  });

  app.post('/api/projects/:id/knowledge/reindex', async (c) => c.json(await search.reindex(registry.require(c.req.param('id')))));

  app.get('/api/projects/:id/knowledge/index', (c) => c.json(search.state(registry.require(c.req.param('id')).id)));

  return app;
}
