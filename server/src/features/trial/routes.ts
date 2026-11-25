import { Hono } from 'hono';
import { isActiveSession, TRIAL_PERIODS, type TrialMarkResponse, type TrialPeriod } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { buildTrial, exportTrial } from './build.ts';
import type { TrialDeps } from './deps.ts';
import { TrialMarks } from './marks.ts';
import { RecordCache } from './records.ts';

const periodOf = (v: string | undefined): TrialPeriod => {
  if (!v) return '30d';
  if (!(TRIAL_PERIODS as readonly string[]).includes(v)) throw new HttpError(`Choose one of: ${TRIAL_PERIODS.join(', ')}.`);
  return v as TrialPeriod;
};

// Reads only; the one write is the person's mark on a session.
export function trialRoutes(deps: TrialDeps): Hono {
  const marks = new TrialMarks(deps.store, deps.config.trialNoteChars);
  const state = { marks, cache: new RecordCache() };
  const app = new Hono();
  const project = (id: string | undefined) => {
    if (!id) return null;
    if (!deps.projects().some((p) => p.id === id)) throw new HttpError('No such project.', 404);
    return id;
  };
  const session = (id: string, finished = false) => {
    const r = deps.sessions().find((x) => x.id === id);
    if (!r) throw new HttpError('No such chat.', 404);
    if (finished && isActiveSession(r.status)) throw new HttpError('A chat can be marked once it has finished.', 409);
    return id;
  };

  app.get('/api/trial', (c) => c.json(buildTrial(deps, state, periodOf(c.req.query('period')), project(c.req.query('projectId')))));

  // Every scope's raw figures; the page saves them as JSON or CSV.
  app.get('/api/trial/export', (c) => c.json(exportTrial(deps, state, periodOf(c.req.query('period')))));

  app.get('/api/trial/marks/:sessionId', (c) => c.json({ mark: marks.of(session(c.req.param('sessionId'))), noteChars: deps.config.trialNoteChars } satisfies TrialMarkResponse));

  app.put('/api/trial/marks/:sessionId', async (c) => {
    const id = session(c.req.param('sessionId'), true);
    return c.json({ mark: marks.set(id, await readBody(c)), noteChars: deps.config.trialNoteChars } satisfies TrialMarkResponse);
  });

  return app;
}
