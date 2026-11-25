import { Hono } from 'hono';
import { LADDER_KINDS, type LadderKind, type LadderReport } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { Ladder } from './ladder.ts';

export function ladderRoutes(ladder: Ladder): Hono {
  const app = new Hono();
  const kindOf = (raw: string): LadderKind => {
    if (!(LADDER_KINDS as readonly string[]).includes(raw)) throw new HttpError(`Unknown job kind; use one of ${LADDER_KINDS.join(', ')}.`, 404);
    return raw as LadderKind;
  };
  app.get('/api/ladder', (c) => c.json(ladder.report() satisfies LadderReport));
  app.post('/api/ladder/approvals/:kind', (c) => { ladder.approve(kindOf(c.req.param('kind'))); return c.json(ladder.report() satisfies LadderReport); });
  app.delete('/api/ladder/approvals/:kind', (c) => { ladder.revoke(kindOf(c.req.param('kind'))); return c.json(ladder.report() satisfies LadderReport); });
  return app;
}
