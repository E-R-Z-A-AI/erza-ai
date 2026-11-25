import { Hono } from 'hono';
import { HttpError, readBody } from '../../shared/http.ts';
import { readOrRefuse } from '../../shared/read-capped.ts';
import type { DeliveryService } from './service.ts';

export interface DeliveryRouteDeps { service: DeliveryService; feedbackBytes: number; feedbackTimeoutMs: number }

export function deliveryRoutes({ service, feedbackBytes, feedbackTimeoutMs }: DeliveryRouteDeps): Hono {
  const app = new Hono();
  app.get('/api/delivery', async (c) => c.json(await service.overview()));
  app.post('/api/delivery/clients', async (c) => c.json(await service.addClient((await readBody(c)).name), 201));
  app.delete('/api/delivery/clients/:id', async (c) => { await service.removeClient(c.req.param('id')); return c.json({ ok: true }); });
  app.post('/api/delivery/deployments', async (c) => c.json(await service.addDeployment(await readBody(c)), 201));
  app.get('/api/delivery/deployments/:id', async (c) => c.json(await service.detail(c.req.param('id'))));
  app.delete('/api/delivery/deployments/:id', async (c) => { await service.removeDeployment(c.req.param('id')); return c.json({ ok: true }); });
  app.put('/api/delivery/deployments/:id/usage-token', async (c) => { await service.setUsageToken(c.req.param('id'), (await readBody(c)).usageToken); return c.json({ ok: true }); });
  app.post('/api/delivery/deployments/:id/pull', async (c) => c.json(await service.pull(c.req.param('id'))));
  app.post('/api/delivery/deployments/:id/feedback', async (c) => {
    if (Number(c.req.header('content-length') ?? 0) > feedbackBytes) throw new HttpError(`The feedback file is larger than ${feedbackBytes} bytes (ACC_DELIVERY_FEEDBACK_BYTES).`, 413);
    const text = await readOrRefuse(c.req.raw.body, feedbackBytes, feedbackTimeoutMs, (message, status) => { throw new HttpError(message, status); });
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new HttpError('The feedback file is not JSON.'); }
    return c.json(await service.importFeedback(c.req.param('id'), raw), 201);
  });
  return app;
}
