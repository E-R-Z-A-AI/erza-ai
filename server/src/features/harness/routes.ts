import { Hono } from 'hono';
import type { AuditActor, FileResponse, KitChangesResponse, KitPlanResponse, KitReplacePlan, KitSource, KitState, Operation, OperationName } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { isPersonal, type ProjectRecord, type ProjectRegistry } from '../projects/index.ts';
import { kitSource, replacePlan } from './kit.ts';
import { kitChanges, updatePlan } from './kit-changes.ts';
import { kitState, readKitFile } from './kit-project.ts';
import type { OperationRunner } from './operations.ts';
import { detectHarness, isOperationName, OPERATIONS, requiresConfirmation } from './workflow.ts';

// Listings carry a head of each output; the full text stays available per operation.
export function briefOperation(record: Operation, limit: number): Operation {
  const cut = (s: string) => (s.length > limit ? `${s.slice(0, limit)}\n…` : s);
  return { ...record, stdout: cut(record.stdout), stderr: cut(record.stderr), json: record.op === 'report' ? null : record.json };
}

const REPORT_CHANGING = new Set(['doctor', 'verify-execute', 'verify-full', 'build-index', 'sync-spec-index']);
const KIT_OPS = new Set(['install-kit', 'update-kit', 'replace-kit']);

export function harnessRoutes({ config, registry, operations, audit = () => {}, allowGateCommands = () => {} }: { config: Config; registry: ProjectRegistry; operations: OperationRunner; audit?: Audit; allowGateCommands?: (projectId: string, root: string) => void }): Hono {
  const app = new Hono();
  const brief = (r: Operation) => briefOperation(r, config.listOutputChars);
  // Reports only read the project, so they stay out of the audit log.
  const start = (p: ProjectRecord, op: OperationName, actor: AuditActor) => {
    const started = operations.start(p.id, p.path, op);
    if (started.joined || op === 'report') return started;
    audit({ actor, area: 'harness', action: 'operation started', projectId: p.id, detail: op, outcome: 'started' });
    void started.done.then((r) => audit({ actor: 'app', area: 'harness', action: 'operation finished', projectId: p.id, detail: `${op}: ${r.message}`, outcome: r.status })).catch(() => undefined);
    return started;
  };

  app.get('/api/projects/:id/operations', (c) => c.json({ operations: operations.history(registry.require(c.req.param('id')).id).map(brief) }));

  app.get('/api/kit', async (c) => c.json(await kitSource(config) satisfies KitSource));
  app.get('/api/kit/changes', async (c) => c.json(await kitChanges(config, registry.list()) satisfies KitChangesResponse));
  // The kit as installed in the project, and one of its files, read-only.
  app.get('/api/projects/:id/kit', async (c) => c.json(await kitState(config, registry.require(c.req.param('id')).path) satisfies KitState));
  app.get('/api/projects/:id/kit/file', (c) => c.json(readKitFile(config, registry.require(c.req.param('id')).path, c.req.query('path') ?? '') satisfies FileResponse));
  app.get('/api/projects/:id/kit-plan', (c) => c.json(updatePlan(config, registry.require(c.req.param('id')).path) satisfies KitPlanResponse));

  // Read-only: the installer lists what -Replace would archive and changes nothing.
  app.get('/api/projects/:id/kit/replace-plan', async (c) => {
    const p = registry.require(c.req.param('id'));
    const kit = await kitSource(config);
    if (!kit.available) throw new HttpError(kit.error ?? 'The Agent Harness Kit was not found.', 409);
    try { return c.json(await replacePlan(config, p.path, c.req.raw.signal) satisfies KitReplacePlan); }
    catch (error) { throw new HttpError((error as Error).message, 502); }
  });

  app.post('/api/projects/:id/operations', async (c) => {
    const p = registry.require(c.req.param('id'));
    if (isPersonal(p)) throw new HttpError('The personal space is not a project, so the kit cannot be installed or run there.', 409);
    const b = await readBody(c);
    if (!isOperationName(b.op) || b.op === 'report') throw new HttpError(`Unknown operation. Allowed: ${Object.keys(OPERATIONS).filter((o) => o !== 'report').join(', ')}.`);
    const layout = detectHarness(p.path).layout;
    if (b.op === 'install-kit' && layout !== 'none') throw new HttpError('The kit is already installed here; update it instead.', 409);
    if (b.op !== 'install-kit' && b.op !== 'replace-kit' && layout === 'none') throw new HttpError('This folder has no Agent Harness Kit installed.', 409);
    if (KIT_OPS.has(b.op)) {
      const kit = await kitSource(config);
      if (!kit.available) throw new HttpError(kit.error ?? 'The Agent Harness Kit was not found.', 409);
    }
    const spec = OPERATIONS[b.op];
    if (requiresConfirmation(b.op) && b.confirm !== true) throw new HttpError(`${spec.label} ${spec.runsProjectCode ? "runs the project's own build and test commands" : `writes ${spec.writes}`}; confirm it explicitly.`, 428);
    const started = start(p, b.op, 'person');
    // A finished report-changing run refreshes the cached report so the screens agree with it.
    void started.done.then(async (r) => {
      if (started.joined) return;
      // A fresh kit leaves a software project with an index to build; then the screens read its report.
      if (KIT_OPS.has(r.op) && r.status === 'passed') {
        if (r.op !== 'update-kit') try { allowGateCommands(p.id, p.path); } catch { /* the rules are a convenience; the install stands */ }
        if (r.op !== 'update-kit' && p.kind !== 'software') {
          audit({ actor: 'app', area: 'projects', action: 'kind changed', projectId: p.id, detail: `${p.kind} to software, after ${r.op}`, outcome: 'software' });
          registry.update(p.id, { kind: 'software' });
        }
        await start(p, 'build-index', 'app').done;
        operations.start(p.id, p.path, 'report');
      } else if (REPORT_CHANGING.has(r.op)) operations.start(p.id, p.path, 'report');
    }).catch(() => undefined);
    return c.json({ operation: brief(started.record), joined: started.joined }, started.joined ? 200 : 202);
  });

  app.get('/api/operations/:opId', (c) => {
    const record = operations.get(c.req.param('opId'));
    if (!record || !registry.get(record.projectId)) throw new HttpError('No such operation.', 404);
    return c.json({ operation: record });
  });

  app.post('/api/operations/:opId/cancel', (c) => {
    const record = operations.get(c.req.param('opId'));
    if (!record) throw new HttpError('No such operation.', 404);
    return c.json({ cancelled: operations.cancel(record.id) });
  });

  return app;
}
