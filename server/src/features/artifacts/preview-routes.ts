import fs from 'node:fs';
import { Hono } from 'hono';
import type { PreviewTicketResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { isWithin, PathError, resolveInside } from '../../shared/paths.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { relativeOf } from './output-routes.ts';
import { extOf, PREVIEW_POLICY, PreviewTickets, previewType, TEXT_MEDIA } from './preview.ts';
import { revealInFolder } from './reveal.ts';
import { isSensitive, isSensitiveOnDisk } from './scan.ts';

export interface PreviewRouteDeps { config: Config; registry: ProjectRegistry; reveal?: (file: string) => void }

// The real file, links resolved, when it lies inside the project; credential files never.
function fileIn(root: string, rel: string): { real: string; bytes: number } {
  if (!rel || isSensitive(rel)) throw new PathError('This file holds credentials; it is never opened or shown.');
  const file = resolveInside(root, rel);
  if (!fs.existsSync(file)) throw new HttpError('No such file inside this project.', 404);
  const real = fs.realpathSync.native(file);
  if (isSensitiveOnDisk(root, rel)) throw new PathError('This file holds credentials; it is never opened or shown.');
  const stat = fs.statSync(real);
  if (!isWithin(fs.realpathSync.native(root), real) || !stat.isFile()) throw new HttpError('No such file inside this project.', 404);
  return { real, bytes: stat.size };
}

export function previewRoutes({ config, registry, reveal = revealInFolder }: PreviewRouteDeps): Hono {
  const app = new Hono();
  const tickets = new PreviewTickets(config.artifactPreviewTicketMs);
  const tooLarge = (bytes: number) => bytes > config.artifactPreviewBytes;

  app.post('/api/projects/:id/artifact/preview', async (c) => {
    const p = registry.require(c.req.param('id'));
    const rel = relativeOf(String((await readBody(c)).path ?? ''));
    const type = previewType(rel);
    if (!type) throw new PathError('This kind of file is not shown by the browser here.');
    const { bytes } = fileIn(p.path, rel);
    if (tooLarge(bytes)) throw new HttpError(`This file is larger than the preview limit (ACC_ARTIFACT_PREVIEW_BYTES).`, 413);
    return c.json({ url: `/preview/${tickets.issue(p.id, rel)}`, type } satisfies PreviewTicketResponse);
  });

  // Loaded by an <img> or a sandboxed frame, so it carries no token; the address itself is the permission, for a while.
  app.get('/preview/:ticket', (c) => {
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.text('Cross-site requests are not allowed.', 403);
    const ticket = tickets.take(c.req.param('ticket'));
    const project = ticket ? registry.get(ticket.projectId) : undefined;
    if (!ticket || !project) return c.text('This preview has expired. Open the file again.', 404);
    const { real, bytes } = fileIn(project.path, ticket.path);
    if (tooLarge(bytes)) return c.text('Larger than the preview limit.', 413);
    c.header('Content-Security-Policy', PREVIEW_POLICY);
    c.header('X-Frame-Options', 'SAMEORIGIN');
    c.header('Content-Type', previewType(ticket.path) ?? 'application/octet-stream');
    const body = TEXT_MEDIA.has(extOf(ticket.path)) ? redactSecrets(fs.readFileSync(real, 'utf8')).text : fs.readFileSync(real);
    return c.body(body);
  });

  app.post('/api/projects/:id/artifact/reveal', async (c) => {
    const p = registry.require(c.req.param('id'));
    const { real } = fileIn(p.path, relativeOf(String((await readBody(c)).path ?? '')));
    reveal(real);
    return c.json({ ok: true });
  });

  return app;
}
