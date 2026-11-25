import { Hono } from 'hono';
import { DASHBOARD_RANGES, DRILL_KINDS, type DashboardRange, type DashboardResponse, type DrillKind } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import { buildActivity, scoped } from './activity.ts';
import type { DashboardDeps } from './deps.ts';
import { Digests } from './digest.ts';
import { drill } from './drill.ts';
import { buildLayers } from './layers.ts';

const oneOf = <T extends string>(list: readonly T[], value: string | undefined, fallback: T): T => {
  if (value === undefined || value === '') return fallback;
  if (!(list as readonly string[]).includes(value)) throw new HttpError(`Choose one of: ${list.join(', ')}.`);
  return value as T;
};

const time = (value: string | undefined, what: string): number => {
  const t = value ? Date.parse(value) : NaN;
  if (Number.isNaN(t)) throw new HttpError(`${what} must be a date and time.`);
  return t;
};

// Reads what the features already know: no network, no index rebuild, nothing started.
export function dashboardRoutes(deps: DashboardDeps, digests = new Digests({ checkCommands: deps.config.evidenceCheckCommands, commandChars: deps.config.dashboardCommandChars })): Hono {
  const { config, projects } = deps;
  const app = new Hono();
  const project = (id: string | undefined): string | null => {
    if (!id) return null;
    if (!projects().some((p) => p.id === id)) throw new HttpError('No such project.', 404);
    return id;
  };

  app.get('/api/dashboard', async (c) => {
    const known = projects();
    return c.json({
      generatedAt: new Date().toISOString(),
      layers: await buildLayers(deps, scoped(deps, digests, null)),
      chain: deps.audit.chain(),
      briefProjects: known.map((p) => ({ id: p.id, name: p.name })),
      briefDays: config.dashboardBriefDays,
    } satisfies DashboardResponse);
  });

  app.get('/api/dashboard/activity', (c) => {
    const range = oneOf<DashboardRange>(DASHBOARD_RANGES, c.req.query('range'), '7d');
    return c.json(buildActivity(deps, digests, range, project(c.req.query('projectId'))));
  });

  app.get('/api/dashboard/sessions', (c) => {
    const q = c.req.query();
    const from = time(q.from, 'from');
    const to = time(q.to, 'to');
    if (to <= from) throw new HttpError('to must come after from.');
    const known = new Map(projects().map((p) => [p.id, p]));
    const software = new Set([...known.values()].filter((p) => p.kind === 'software').map((p) => p.id));
    return c.json(drill(scoped(deps, digests, project(q.projectId)), {
      kind: oneOf<DrillKind>(DRILL_KINDS, q.kind, 'ended'), from, to, status: q.status || null,
      provider: q.provider ?? null, model: q.model ?? null,
    }, config.dashboardDrillRows, (id, fallback) => known.get(id)?.name ?? fallback, software));
  });

  return app;
}
