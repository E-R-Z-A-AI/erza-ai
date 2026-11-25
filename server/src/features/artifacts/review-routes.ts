import fs from 'node:fs';
import { Hono } from 'hono';
import type { ReviewComment, ReviewCommentsResponse, ReviewMessageResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { PathError, resolveInside } from '../../shared/paths.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { relativeOf } from './output-routes.ts';
import { composeReviewMessage } from './review-message.ts';
import type { NewComment, ReviewStore } from './review-store.ts';
import { isSensitive } from './scan.ts';

export interface ReviewRouteDeps { config: Config; registry: ProjectRegistry; reviews: ReviewStore; audit: Audit }

const text = (v: unknown, name: string, max: number, min = 0): string => {
  if (typeof v !== 'string' || v.length < min || v.length > max) throw new HttpError(`${name} must be text of ${min ? `${min} to ` : 'at most '}${max} characters.`);
  return v;
};

export function reviewRoutes({ config, registry, reviews, audit }: ReviewRouteDeps): Hono {
  const app = new Hono();

  // Only an existing file of the project, and never a credential file, takes comments.
  const checkedPath = (root: string, raw: unknown): string => {
    const rel = relativeOf(typeof raw === 'string' ? raw : '');
    if (!rel || isSensitive(rel)) throw new PathError('This file holds credentials or is not a file of the project; it takes no comments.');
    const file = resolveInside(root, rel);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError('No such file inside this project.', 404);
    return rel;
  };

  app.get('/api/projects/:id/comments', (c) => {
    const p = registry.require(c.req.param('id'));
    return c.json({ comments: reviews.list(p.id), perFile: config.artifactReviewPerFile, textChars: config.artifactReviewTextChars } satisfies ReviewCommentsResponse);
  });

  app.post('/api/projects/:id/comments', async (c) => {
    const p = registry.require(c.req.param('id'));
    const b = await readBody(c);
    const context = config.artifactReviewContextChars;
    if (!Number.isInteger(b.at) || (b.at as number) < 0) throw new HttpError('at must be the position of the quote in the file.');
    if (b.turn != null && !Number.isInteger(b.turn)) throw new HttpError('turn must be a whole number.');
    const input: NewComment = {
      path: checkedPath(p.path, b.path),
      quote: text(b.quote, 'quote', config.artifactReviewQuoteChars, 1),
      prefix: text(b.prefix ?? '', 'prefix', context),
      suffix: text(b.suffix ?? '', 'suffix', context),
      at: b.at as number,
      text: text(typeof b.text === 'string' ? b.text.trim() : b.text, 'The comment', config.artifactReviewTextChars, 1),
      sessionId: b.sessionId == null ? null : text(b.sessionId, 'sessionId', 200, 1),
      turn: (b.turn as number | null | undefined) ?? null,
    };
    return c.json({ comment: reviews.add(p.id, input) }, 201);
  });

  app.patch('/api/projects/:id/comments/:cid', async (c) => {
    const p = registry.require(c.req.param('id'));
    const b = await readBody(c);
    const patch: Partial<Pick<ReviewComment, 'text' | 'resolved'>> = {};
    if (b.text !== undefined) patch.text = text(typeof b.text === 'string' ? b.text.trim() : b.text, 'The comment', config.artifactReviewTextChars, 1);
    if (b.resolved !== undefined) {
      if (typeof b.resolved !== 'boolean') throw new HttpError('resolved must be true or false.');
      patch.resolved = b.resolved;
    }
    return c.json({ comment: reviews.update(p.id, c.req.param('cid'), patch) });
  });

  app.delete('/api/projects/:id/comments/:cid', (c) => {
    const p = registry.require(c.req.param('id'));
    reviews.remove(p.id, c.req.param('cid'));
    return c.json({ ok: true });
  });

  // Composes one message from open comments. hand: the person put it into a conversation, so the comments are marked.
  app.post('/api/projects/:id/comments/message', async (c) => {
    const p = registry.require(c.req.param('id'));
    const b = await readBody(c);
    if (!Array.isArray(b.ids) || !b.ids.every((id) => typeof id === 'string')) throw new HttpError('ids must list the comments to send.');
    const wanted = new Set(b.ids as string[]);
    const chosen = reviews.list(p.id).filter((x) => wanted.has(x.id) && !x.resolved && !isSensitive(x.path));
    if (!chosen.length) throw new HttpError('None of these comments is open; there is nothing to send.', 404);
    const message = composeReviewMessage(chosen, { newChat: b.newChat === true, labelChars: config.untrustedLabelChars });
    const files = new Set(chosen.map((x) => x.path)).size;
    if (b.hand === true) {
      reviews.handed(p.id, chosen.map((x) => x.id));
      audit({ actor: 'person', area: 'artifacts', action: 'review comments handed to a chat', projectId: p.id, detail: `${chosen.length} comments on ${files} files: ${chosen.map((x) => x.id).join(', ')}`, outcome: b.newChat === true ? 'new chat' : 'same conversation' });
    }
    return c.json({ message, comments: chosen.length, files } satisfies ReviewMessageResponse);
  });

  return app;
}
