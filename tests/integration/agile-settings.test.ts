import { describe, expect, it } from 'vitest';
import type { ReviewQueue } from '../../contracts/agile.ts';
import type { AgileSettings } from '../../contracts/iterations.ts';
import { boardWorld } from '../support/board.ts';
import { workPath } from '../support/agile.ts';

describe('per-project agile settings', () => {
  it('gives a project its own review limit, which wins over the instance default and can be cleared', async () => {
    const w = boardWorld({ ACC_AGILE_REVIEW_LIMIT: '5' });
    try {
      const limit = async () => (await w.call<ReviewQueue>(workPath(w, '/review-queue'))).body.limit;
      expect(await limit()).toBe(5);
      const patch = (agile: unknown) => w.call(`/api/projects/${w.projectId}`, 'PATCH', { agile });
      expect((await patch({ reviewLimit: 1 })).status).toBe(200);
      expect(await limit()).toBe(1);
      expect((await w.call<AgileSettings>(workPath(w, '/settings'))).body).toEqual({ iterations: false, reviewLimit: 1 });
      const review = await w.add('Waiting');
      await w.call(`/cards/${review.id}/move`, 'POST', { status: 'in_review' });
      const next = await w.add('Next');
      const refused = await w.call<{ code?: string }>(`/cards/${next.id}/start-plan`, 'POST', {});
      expect(refused.body.code).toBe('review-full');
      expect((await patch({ reviewLimit: null })).status).toBe(200);
      expect(await limit()).toBe(5);
    } finally { await w.close(); }
  }, 90_000);

  it('refuses settings that are not settings', async () => {
    const w = boardWorld();
    try {
      for (const bad of ['yes', { iterations: 'on' }, { reviewLimit: -1 }, { reviewLimit: 1.5 }]) expect((await w.call(`/api/projects/${w.projectId}`, 'PATCH', { agile: bad })).status, JSON.stringify(bad)).toBe(400);
    } finally { await w.close(); }
  }, 90_000);
});
