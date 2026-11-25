import { Hono } from 'hono';
import type { ProjectWorkflowsResponse, RunItemsResponse } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Scope } from '../../access/index.ts';
import type { WorkflowStore } from '../store.ts';
import { runItemOf } from './map-items.ts';
import { openRootRun } from './open-runs.ts';
import type { RunStore } from './run-store.ts';
import type { RunService } from './service.ts';

export interface ProjectRouteDeps { scope: Scope; service: Pick<RunService, 'state'>; runs: RunStore; workflows: Pick<WorkflowStore, 'list' | 'version'>; itemsPage: number }

const NODE = /^[\w.-]{1,100}$/;

// The workflows linked to a project, and the items of a map step of a run.
export function projectWorkflowRoutes({ scope, service, runs, workflows, itemsPage }: ProjectRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/projects/:id/workflows', async (c) => {
    const projectId = c.req.param('id');
    const out: ProjectWorkflowsResponse['workflows'] = [];
    for (const w of await workflows.list()) {
      if (!w.publishedVersionId || w.active === false || w.scope.kind !== scope.kind || w.scope.id !== scope.id) continue;
      const settings = (await workflows.version(w.id, w.publishedVersionId)).definition.settings;
      if (settings?.projectId !== projectId) continue;
      out.push({ id: w.id, name: w.name, chatStart: settings.chatStart === true, openRunId: await openRootRun(runs, w.id, projectId) });
    }
    return c.json({ workflows: out } satisfies ProjectWorkflowsResponse);
  });

  app.get('/api/workflow-runs/:rid/items', async (c) => {
    const runId = c.req.param('rid');
    await service.state(runId, scope);
    const node = c.req.query('node') ?? '';
    if (!NODE.test(node)) throw new HttpError('node: the id of a map step of this run.');
    const raw = c.req.query('after');
    const after = raw === undefined || raw === '' ? -1 : Number(raw);
    if (!Number.isInteger(after) || after < -1) throw new HttpError('after: the next value of the page before.');
    const key = await runs.maps.latestKey(runId, node);
    if (!key) return c.json({ items: [], next: null } satisfies RunItemsResponse);
    const rows = (await runs.maps.rows(runId, key, after, itemsPage + 1)).filter((r) => r.state !== 'new');
    const page = rows.slice(0, itemsPage);
    const cost = async (child: string | null) => {
      if (!child) return null;
      const priced = (await runs.steps(child)).map((s) => s.costUsd).filter((x): x is number => x !== null);
      return priced.length ? priced.reduce((a, b) => a + b, 0) : null;
    };
    const items = (await Promise.all(page.map(async (r) => runItemOf(r, await cost(r.child))))).filter((i) => i !== null);
    return c.json({ items, next: rows.length > itemsPage ? String(page.at(-1)!.idx) : null } satisfies RunItemsResponse);
  });

  return app;
}
