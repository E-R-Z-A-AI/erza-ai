import { randomUUID } from 'node:crypto';
import type { ReviewComment } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';

export type NewComment = Pick<ReviewComment, 'path' | 'quote' | 'prefix' | 'suffix' | 'at' | 'text' | 'sessionId' | 'turn'>;
type Limits = Pick<Config, 'artifactReviewPerFile' | 'artifactReviewPerProject'>;

const fileOf = (projectId: string) => `reviews/${Buffer.from(projectId).toString('hex')}.json`;

// The person's comments on project files, one file per project in ERZA's data folder, never in the project.
export class ReviewStore {
  private readonly store: Store;
  private readonly limits: Limits;

  constructor(store: Store, limits: Limits) { this.store = store; this.limits = limits; }

  list(projectId: string): ReviewComment[] {
    const name = fileOf(projectId);
    try {
      const held = this.store.readJson<{ comments?: unknown }>(name, {});
      return Array.isArray(held.comments) ? held.comments.filter((c): c is ReviewComment => typeof c?.id === 'string' && typeof c.path === 'string') : [];
    } catch {
      this.store.quarantine(name);
      return [];
    }
  }

  add(projectId: string, input: NewComment, now = new Date().toISOString()): ReviewComment {
    const all = this.list(projectId);
    if (all.length >= this.limits.artifactReviewPerProject) throw new HttpError(`This project already holds ${this.limits.artifactReviewPerProject} comments (ACC_ARTIFACT_REVIEW_PER_PROJECT). Remove some first.`, 409);
    if (all.filter((c) => c.path === input.path).length >= this.limits.artifactReviewPerFile) throw new HttpError(`This file already has ${this.limits.artifactReviewPerFile} comments (ACC_ARTIFACT_REVIEW_PER_FILE). Remove some first.`, 409);
    const comment: ReviewComment = { ...input, id: randomUUID(), createdAt: now, updatedAt: now, resolved: false, handedAt: null };
    this.save(projectId, [...all, comment]);
    return comment;
  }

  update(projectId: string, id: string, patch: Partial<Pick<ReviewComment, 'text' | 'resolved'>>, now = new Date().toISOString()): ReviewComment {
    const all = this.list(projectId);
    const held = all.find((c) => c.id === id);
    if (!held) throw new HttpError('No such comment; it may have been removed.', 404);
    const next = { ...held, ...patch, updatedAt: now };
    this.save(projectId, all.map((c) => (c.id === id ? next : c)));
    return next;
  }

  handed(projectId: string, ids: string[], now = new Date().toISOString()): void {
    const wanted = new Set(ids);
    this.save(projectId, this.list(projectId).map((c) => (wanted.has(c.id) ? { ...c, handedAt: now } : c)));
  }

  remove(projectId: string, id: string): void {
    const all = this.list(projectId);
    if (!all.some((c) => c.id === id)) throw new HttpError('No such comment; it may have been removed.', 404);
    this.save(projectId, all.filter((c) => c.id !== id));
  }

  forgetProject(projectId: string): void { this.store.removeJson(fileOf(projectId)); }

  private save(projectId: string, comments: ReviewComment[]): void {
    if (comments.length) this.store.writeJson(fileOf(projectId), { comments });
    else this.store.removeJson(fileOf(projectId));
  }
}
