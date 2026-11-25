import { Hono, type Context } from 'hono';
import type { AgentImpactResponse, AgentOutlineResponse, AgentMemoryResponse, AgentOcrResponse, AgentRelatedResponse, AgentTranscribeResponse, KnowledgeSearchResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import type { ArtifactIndex, SessionActivity } from '../artifacts/index.ts';
import type { KnowledgeMap, KnowledgeRetrieval, KnowledgeSearch } from '../knowledge/index.ts';
import type { MemoryStore } from '../memory/index.ts';
import type { ModelServices } from '../models/index.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { modelInput } from './files.ts';

export interface AgentToolDeps {
  config: Config;
  registry: ProjectRegistry;
  artifacts: ArtifactIndex;
  memory: MemoryStore;
  models: ModelServices;
  sessionActivity: (projectId: string) => SessionActivity[];
  // The folder a session works in, which is its own copy when the session is isolated.
  sessionRoot: (sessionId: string) => string | undefined;
  retrieval: KnowledgeRetrieval;
  map: KnowledgeMap;
  search: KnowledgeSearch;
}

const missing = (what: string) => new HttpError(`No ${what} service is set up in ERZA → Models. Ask the person to set one up there, or do without it.`, 503);

// What ERZA's built-in MCP server calls for a session. Read-only: nothing here writes to the project or to memory.
export function agentToolRoutes({ config, registry, artifacts, memory, models, sessionActivity, sessionRoot, retrieval, map, search }: AgentToolDeps): Hono {
  const app = new Hono();
  const limit = config.agentToolTextChars;
  const folder = (c: Context, projectPath: string) => {
    const credential = c.get(CREDENTIAL_KEY) as Credential | undefined;
    return (credential?.kind === 'session' ? sessionRoot(credential.sessionId) : undefined) ?? projectPath;
  };
  const signal = (request: Request) => AbortSignal.any([request.signal, AbortSignal.timeout(config.agentToolTimeoutMs)]);

  app.post('/api/projects/:id/tools/knowledge-search', async (c) => {
    const p = registry.require(c.req.param('id'));
    const body = await readBody(c);
    if (typeof body.query !== 'string' || !body.query.trim()) throw new HttpError('query must be the words to search for.');
    const wanted = body.limit === undefined ? config.knowledgeSearchLimit : Number(body.limit);
    if (!Number.isInteger(wanted) || wanted < 1) throw new HttpError('limit must be a positive whole number.');
    return c.json(await retrieval.ask(p, body.query.trim(), Math.min(wanted, config.knowledgeSearchLimit), sessionActivity(p.id)) satisfies KnowledgeSearchResponse);
  });

  app.post('/api/projects/:id/tools/related-files', async (c) => {
    const p = registry.require(c.req.param('id'));
    const body = await readBody(c);
    if (typeof body.path !== 'string' || !body.path.trim()) throw new HttpError('path must be the file\'s path relative to the project folder.');
    return c.json(await map.related(p, body.path) satisfies AgentRelatedResponse);
  });

  app.post('/api/projects/:id/tools/impact', async (c) => {
    const p = registry.require(c.req.param('id'));
    const body = await readBody(c);
    if (typeof body.path !== 'string' || !body.path.trim()) throw new HttpError('path must be the file\'s path relative to the project folder.');
    return c.json(await map.impact(p, body.path) satisfies AgentImpactResponse);
  });

  app.post('/api/projects/:id/tools/file-outline', async (c) => {
    const p = registry.require(c.req.param('id'));
    const body = await readBody(c);
    if (typeof body.path !== 'string' || !body.path.trim()) throw new HttpError('path must be the file\'s path relative to the project folder.');
    return c.json(await search.outline(p, body.path) satisfies AgentOutlineResponse);
  });

  app.post('/api/projects/:id/tools/transcribe', async (c) => {
    const p = registry.require(c.req.param('id'));
    const service = models.transcriber();
    if (!service) throw missing('transcription');
    const body = await readBody(c);
    const file = modelInput(folder(c, p.path), body.path, service.accepts, config.agentToolFileBytes);
    const result = await service.transcribe({ path: file.real, mime: file.mime }, signal(c.req.raw));
    let room = limit;
    const segments = result.segments.filter((s) => (room -= s.text.length) >= 0);
    return c.json({ path: String(body.path), service: service.id, text: result.text.slice(0, limit), segments, truncated: result.text.length > limit || segments.length < result.segments.length } satisfies AgentTranscribeResponse);
  });

  app.post('/api/projects/:id/tools/ocr', async (c) => {
    const p = registry.require(c.req.param('id'));
    const service = models.ocr();
    if (!service) throw missing('OCR');
    const body = await readBody(c);
    const file = modelInput(folder(c, p.path), body.path, service.accepts, config.agentToolFileBytes);
    const markdown = await service.toMarkdown({ path: file.real, mime: file.mime }, signal(c.req.raw));
    return c.json({ path: String(body.path), service: service.id, markdown: markdown.slice(0, limit), truncated: markdown.length > limit } satisfies AgentOcrResponse);
  });

  app.post('/api/projects/:id/tools/memory-recall', (c) => {
    const p = registry.known(c.req.param('id'));
    const withheld = memory.withheld(p.id);
    const { identity, entries } = withheld ? { identity: '', entries: [] } : memory.forSession(p.id);
    return c.json({ identity, entries: entries.map(({ kind, text, createdAt }) => ({ kind, text, createdAt })), withheld } satisfies AgentMemoryResponse);
  });

  return app;
}
