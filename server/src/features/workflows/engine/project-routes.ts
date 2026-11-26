import { Hono, type Context } from 'hono';
import type { ProjectWorkflowsResponse, RunItemsResponse, WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError } from '../../../shared/http.ts';
import type { Scope } from '../../access/index.ts';
import type { WorkflowStore } from '../store.ts';
import type { itemRetry } from './item-retry.ts';
import { runItemOf } from './map-items.ts';
import { lastRootRun, openRootRun } from './open-runs.ts';
import { itemSteps, workflowRole } from './project-roles.ts';
import type { RunStore } from './run-store.ts';
import type { RunService } from './service.ts';

// here: the request comes from the ERZA page on this computer; retry: absent, items never start again.
export interface ProjectRouteDeps { scope: Scope; service: Pick<RunService, 'state'>; runs: RunStore; workflows: Pick<WorkflowStore, 'list' | 'version'>; itemsPage: number; itemsMax?: number; here?: (c: Context) => boolean; retry?: ReturnType<typeof itemRetry>; audit?: Audit }

const NODE = /^[\w.-]{1,100}$/;

// The workflows linked to a project, and the items of a map step of a run.
export function projectWorkflowRoutes({ scope, service, runs, workflows, itemsPage, itemsMax, here, retry, audit }: ProjectRouteDeps): Hono {
  const app = new Hono();

  app.get('/api/projects/:id/workflows', async (c) => {
    const projectId = c.req.param('id');
    const published = new Map<string, { id: string; name: string; def: WorkflowDefinition }>();
    for (const w of await workflows.list()) {
      if (!w.publishedVersionId || w.active === false || w.scope.kind !== scope.kind || w.scope.id !== scope.id) continue;
      published.set(w.id, { id: w.id, name: w.name, def: (await workflows.version(w.id, w.publishedVersionId)).definition });
    }
    const linked = [...published.values()].filter((w) => w.def.settings?.projectId === projectId);
    const out: ProjectWorkflowsResponse['workflows'] = [];
    for (const w of linked) {
      out.push({
        id: w.id, name: w.name, chatStart: w.def.settings?.chatStart === true, openRunId: await openRootRun(runs, w.id, projectId),
        ...workflowRole(w.id, w.def, linked), steps: itemSteps(w.def, (id) => published.get(id)?.def ?? null), lastRun: await lastRootRun(runs, w.id, projectId),
      });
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

  // No body is read: the item starts again with its own input, workflow, card and scope.
  app.post('/api/workflow-runs/:rid/items/:index/retry', async (c) => {
    const runId = c.req.param('rid');
    if (!retry || !here?.(c)) {
      audit?.({ actor: 'person', area: 'workflows', action: 'item retry refused', detail: `run ${runId}: not from the ERZA page on this computer`, outcome: 'denied' });
      throw new HttpError('An item starts again only from the ERZA page on this computer.', 403);
    }
    const node = c.req.query('node') ?? '';
    if (!NODE.test(node)) throw new HttpError('node: the id of a map step of this run.');
    const index = Number(c.req.param('index'));
    if (!Number.isSafeInteger(index) || index < 0) throw new HttpError('index: the number of an item of this step.');
    if (itemsMax !== undefined && index >= itemsMax) throw new HttpError('No such item in this step of the run.', 404);
    return c.json(await retry(runId, node, index, scope));
  });

  return app;
}
