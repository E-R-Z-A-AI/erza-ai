import { Hono } from 'hono';
import type { CardCostsResponse, EstimateResponse, ProposeResponse } from '../../../../../contracts/estimate.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { EstimateService } from './service.ts';

export interface EstimateRouteDeps { estimates: EstimateService; audit: Audit; known: (projectId: string) => void; basisChars: number }

const number = (v: unknown, what: string, whole = false): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (whole && !Number.isInteger(v))) throw new HttpError(`${what} must be a number, 0 or more${whole ? ', and whole' : ''}.`);
  return v;
};

export function estimateRoutes({ estimates, audit, known, basisChars }: EstimateRouteDeps): Hono {
  const app = new Hono();
  const card = (c: { req: { param(k: string): string } }) => { known(c.req.param('id')); return [c.req.param('id'), c.req.param('cid')] as const; };

  app.get('/api/projects/:id/work/cards/:cid/estimate', async (c) => c.json(await estimates.read(...card(c)) satisfies EstimateResponse));

  app.put('/api/projects/:id/work/cards/:cid/estimate', async (c) => {
    const [projectId, cardId] = card(c);
    const body = await readBody(c);
    const reviewRounds = body.reviewRounds === undefined ? undefined : number(body.reviewRounds, 'reviewRounds', true);
    if (reviewRounds === 0) throw new HttpError('reviewRounds must be at least 1.');
    const estimate = await estimates.set(projectId, cardId, {
      usd: number(body.usd, 'usd'),
      minutes: body.minutes === undefined || body.minutes === null ? null : number(body.minutes, 'minutes'),
      ...(reviewRounds === undefined ? {} : { reviewRounds }),
      ...(typeof body.from === 'string' && body.from.trim() ? { from: body.from.trim().slice(0, basisChars) } : {}),
      ...(body.fromBy === 'model' ? { fromBy: 'model' as const } : {}),
    });
    audit({ actor: 'person', area: 'agile', action: 'estimate set', projectId, detail: `card ${cardId}: $${estimate.usd}`, outcome: 'saved' });
    return c.json({ estimate });
  });

  app.post('/api/projects/:id/work/cards/:cid/estimate/propose', async (c) => {
    const [projectId, cardId] = card(c);
    const result = await estimates.propose(projectId, cardId);
    audit({ actor: 'person', area: 'agile', action: 'estimate proposed', projectId, detail: `card ${cardId}: ${result.proposal ? `from ${result.proposal.by}` : 'no proposal'}`, outcome: result.proposal ? 'proposed' : 'none' });
    return c.json(result satisfies ProposeResponse);
  });

  app.get('/api/projects/:id/work/estimates', async (c) => {
    known(c.req.param('id'));
    return c.json({ cards: await estimates.costs(c.req.param('id')) } satisfies CardCostsResponse);
  });

  app.get('/api/projects/:id/work/velocity', async (c) => {
    known(c.req.param('id'));
    const raw = c.req.query('windowDays');
    const days = raw === undefined ? undefined : Number.parseInt(raw, 10);
    if (days !== undefined && !(days > 0)) throw new HttpError('windowDays must be a positive whole number.');
    return c.json(await estimates.velocity(c.req.param('id'), days));
  });

  return app;
}
