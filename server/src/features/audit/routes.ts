import { Hono } from 'hono';
import { AUDIT_AREAS, type AuditArea, type AuditResponse } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { AuditLog } from './log.ts';

export function auditRoutes({ audit }: { audit: AuditLog }): Hono {
  const app = new Hono();

  app.get('/api/audit', (c) => {
    const area = c.req.query('area') || undefined;
    if (area && !AUDIT_AREAS.includes(area as AuditArea)) throw new HttpError(`area must be one of ${AUDIT_AREAS.join(', ')}.`);
    const limit = Number.parseInt(c.req.query('limit') ?? '', 10);
    return c.json(audit.snapshot({ area, projectId: c.req.query('projectId') || undefined, limit: Number.isFinite(limit) ? limit : undefined }) satisfies AuditResponse);
  });

  return app;
}
