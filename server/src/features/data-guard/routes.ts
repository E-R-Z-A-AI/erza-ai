import { Hono } from 'hono';
import type { DataBoundaryReport, HeldLabelsResponse, SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import { LABELS, type Label } from './labels.ts';
import type { DataGuard } from './guard.ts';

interface Deps {
  boundary: () => DataBoundaryReport;
  session: (id: string) => { record: SessionRecord; guard: DataGuard } | undefined;
  audit: Audit;
}

export function dataGuardRoutes({ boundary, session, audit }: Deps): Hono {
  const app = new Hono();
  app.get('/api/data-guard/boundary', (c) => c.json(boundary()));
  const known = (id: string) => {
    const found = session(id);
    if (!found) throw new HttpError('No such session.', 404);
    return found;
  };
  app.get('/api/sessions/:id/data-labels', (c) => c.json({ labels: known(c.req.param('id')).guard.sources() } satisfies HeldLabelsResponse));
  app.post('/api/sessions/:id/data-labels/:label/clear', (c) => {
    const { record, guard } = known(c.req.param('id'));
    const label = c.req.param('label') as Label;
    if (!LABELS.includes(label)) throw new HttpError('Unknown label.', 404);
    if (record.unattended) throw new HttpError('An unattended run has nobody to allow this; start it again attended.', 409);
    const source = guard.clear(label);
    if (source === undefined) throw new HttpError('This session does not hold that label.', 404);
    audit({ actor: 'person', area: 'approvals', action: 'data label cleared', projectId: record.projectId, sessionId: record.id, detail: `${label} (${source})`, outcome: 'allowed' });
    return c.json({ labels: guard.sources() } satisfies HeldLabelsResponse);
  });
  return app;
}
