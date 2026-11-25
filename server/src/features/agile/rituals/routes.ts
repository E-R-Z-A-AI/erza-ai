import { Hono, type Context } from 'hono';
import type { Digest, IterationReview, RetroProposeInput, RetroResponse, RitualSettings } from '../../../../../contracts/rituals.ts';
import type { ImprovementTarget } from '../../../../../contracts/improvement.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { RitualService } from './service.ts';

export interface RitualRouteDeps { rituals: RitualService; iterationsOn: (projectId: string) => boolean; known: (projectId: string) => void; audit: Audit }

export function ritualRoutes({ rituals, iterationsOn, known, audit }: RitualRouteDeps): Hono {
  const app = new Hono();
  const project = (c: Context): string => { const id = c.req.param('id') ?? ''; known(id); return id; };
  const withIterations = (c: Context): string => {
    const id = project(c);
    if (!iterationsOn(id)) throw new HttpError('Iterations are off for this project.', 404);
    return id;
  };
  const base = '/api/projects/:id/work';

  app.get(`${base}/digest`, async (c) => c.json(await rituals.preview(project(c)) satisfies Digest));
  app.get(`${base}/rituals`, async (c) => c.json(await rituals.settings(project(c)) satisfies RitualSettings));
  app.put(`${base}/rituals`, async (c) => {
    const id = project(c);
    const next = await rituals.save(id, await readBody(c));
    audit({ actor: 'person', area: 'agile', action: 'rituals changed', projectId: id, detail: `digest ${next.digest.enabled ? `at ${next.digest.hour}:00` : 'off'}, chat ${next.digest.channels ? 'on' : 'off'}; review ${next.review.enabled ? 'on' : 'off'}; retro ${next.retro.enabled ? 'on' : 'off'}`, outcome: 'changed' });
    return c.json(next satisfies RitualSettings);
  });
  app.get(`${base}/iterations/:iid/review`, async (c) => c.json(await rituals.reviewOf(withIterations(c), c.req.param('iid')) satisfies IterationReview));
  app.get(`${base}/iterations/:iid/retro`, async (c) => c.json(await rituals.retroOf(withIterations(c), c.req.param('iid')) satisfies RetroResponse));
  app.post(`${base}/iterations/:iid/retro/proposals`, async (c) => {
    const id = withIterations(c);
    const body = await readBody(c) as Partial<RetroProposeInput>;
    const made = await rituals.proposeTry(id, c.req.param('iid'), body.line, body.target as ImprovementTarget);
    audit({ actor: 'person', area: 'agile', action: 'retro line proposed', projectId: id, detail: `proposal ${made.id}`, outcome: 'open' });
    return c.json(made, 201);
  });
  return app;
}
