import { Hono } from 'hono';
import { BackgroundSettingSchema, ConsentAnswerSchema } from '../../../../contracts/background.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { BackgroundService } from './service.ts';

export function backgroundRoutes(service: BackgroundService): Hono {
  const app = new Hono();

  app.get('/api/background', async (c) => c.json(await service.overview()));

  app.get('/api/background/spend', async (c) => c.json(await service.projectSpend()));

  app.put('/api/background/setting', async (c) => {
    const parsed = BackgroundSettingSchema.safeParse(await readBody(c));
    if (!parsed.success) throw new HttpError(`The background setting is { choice, monthlyCapUsd, paused }: ${parsed.error.issues[0]?.message ?? 'invalid'}.`);
    return c.json(await service.saveSetting(parsed.data));
  });

  app.post('/api/background/consent/:projectId', async (c) => {
    const parsed = ConsentAnswerSchema.safeParse(await readBody(c));
    if (!parsed.success) throw new HttpError(`The answer is { decision: allow, code-only or never, model? }: ${parsed.error.issues[0]?.message ?? 'invalid'}.`);
    return c.json({ consent: await service.answer(c.req.param('projectId'), parsed.data.decision, parsed.data.model ?? { kind: 'ask' }) });
  });

  return app;
}
