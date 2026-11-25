import { Hono } from 'hono';
import type { FileResponse } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import { PathError, readText, resolveInside } from '../../shared/paths.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { outputRoutes, relativeOf, type OutputRouteDeps } from './output-routes.ts';
import { previewRoutes } from './preview-routes.ts';
import { reviewRoutes, type ReviewRouteDeps } from './review-routes.ts';
import { type ArtifactSort, isPreviewable, isSensitiveOnDisk, ORIGIN_KINDS, SORTS } from './scan.ts';

export type ArtifactRouteDeps = OutputRouteDeps & Omit<ReviewRouteDeps, 'registry' | 'config'> & { reveal?: (file: string) => void };

export function artifactRoutes(deps: ArtifactRouteDeps): Hono {
  const { config, registry, index, sessionActivity } = deps;
  const app = new Hono();

  app.get('/api/projects/:id/artifacts', (c) => {
    const p = registry.require(c.req.param('id'));
    const origin = c.req.query('origin') || undefined;
    if (origin && !(ORIGIN_KINDS as string[]).includes(origin)) throw new HttpError(`origin must be one of ${ORIGIN_KINDS.join(', ')}.`);
    const sort = c.req.query('sort') || 'recent';
    if (!(SORTS as readonly string[]).includes(sort)) throw new HttpError(`sort must be one of ${SORTS.join(', ')}.`);
    return c.json(index.list(p.path, sessionActivity(p.id), { q: c.req.query('q'), type: c.req.query('type') || undefined, origin, sort: sort as ArtifactSort, fresh: c.req.query('fresh') === '1' }));
  });

  // One text file of the project, for reading. Credential files and anything that is not text are refused.
  app.get('/api/projects/:id/artifact', (c) => {
    const p = registry.require(c.req.param('id'));
    const rel = relativeOf(c.req.query('path'));
    if (!isPreviewable(rel)) throw new PathError('This kind of file cannot be previewed here.');
    if (isSensitiveOnDisk(p.path, rel)) throw new PathError('This file holds credentials; it is never opened or shown.');
    const text = readText(p.path, resolveInside(p.path, rel), config.fileLimitChars);
    if (text === null) throw new HttpError('No such file inside this project.', 404);
    if (text.includes('\0')) throw new PathError('This file is not text.');
    return c.json({ path: rel, ...redactSecrets(text), truncated: text.length >= config.fileLimitChars } satisfies FileResponse);
  });

  app.route('/', outputRoutes(deps));
  app.route('/', previewRoutes({ config, registry, reveal: deps.reveal }));
  app.route('/', reviewRoutes(deps));
  return app;
}
