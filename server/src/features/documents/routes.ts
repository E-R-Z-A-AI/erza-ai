import { Hono } from 'hono';
import type { DocumentsAnswerResponse, DocumentsSearchResponse, DocumentsState } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { DocumentIndex } from './service.ts';

const question = (v: unknown, max: number): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError('Ask a question.');
  if (v.length > max) throw new HttpError(`The question is longer than ${max} characters.`);
  return v.trim();
};

export function documentRoutes({ config, registry, index }: { config: Config; registry: ProjectRegistry; index: DocumentIndex }): Hono {
  const app = new Hono();
  // projectId absent: every project's documents.
  const scope = (id: unknown) => (typeof id === 'string' && id ? [registry.require(id)] : registry.list());

  app.get('/api/projects/:id/documents', async (c) => c.json(await index.state(registry.require(c.req.param('id'))) satisfies DocumentsState));

  // The pass runs on; the answer is the state when it started.
  app.post('/api/projects/:id/documents/reindex', async (c) => {
    const p = registry.require(c.req.param('id'));
    void index.index(p).catch(() => undefined);
    return c.json(await index.state(p) satisfies DocumentsState, 202);
  });

  app.post('/api/documents/search', async (c) => {
    const b = await readBody(c);
    return c.json(await index.search(scope(b.projectId), question(b.query, config.promptLimitChars)) satisfies DocumentsSearchResponse);
  });

  app.post('/api/documents/ask', async (c) => {
    const b = await readBody(c);
    try { return c.json(await index.answer(scope(b.projectId), question(b.question, config.promptLimitChars)) satisfies DocumentsAnswerResponse); } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(`The answer could not be written: ${(error as Error).message}`, 502);
    }
  });

  return app;
}
