import { Hono, type Context } from 'hono';
import type { CheckResult, GettingStartedSteps, LifecycleChecksResponse, StopResponse, UpdateKind, VersionStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { viaRemote } from '../../shared/remote.ts';
import { allowedHost } from '../../shared/security.ts';
import { runChecks, type Bridge, type ModelTarget } from './checks.ts';
import { machineProbes, REPO_ROOT } from './probes.ts';
import type { BoundaryProvider } from './data-boundary.ts';
import type { Updater } from './update.ts';

export interface ActiveSession { title: string; status: string }

export interface LifecycleDeps {
  config: Config;
  audit: Audit;
  bridge: Bridge;
  models: () => ModelTarget[];
  providers?: () => BoundaryProvider[];
  steps: () => GettingStartedSteps;
  running: () => ActiveSession[];
  // Left out (tests, embedding), stopping is refused.
  shutdown?: (reason: string) => void;
  checks?: () => Promise<CheckResult[]>;
  // Left out, the version is not reported and updating or restarting is refused.
  version?: { status: (fresh: boolean) => Promise<VersionStatus> };
  updater?: Updater;
  // The embedded database's dump, for a backup made from the command line while ERZA holds it.
  structuredDump?: () => Promise<Uint8Array | null>;
}

// One rule for stop, update and restart: a session that runs or waits for an approval is never cut off unasked.
export function busyMessage(active: ActiveSession[]): string | null {
  const n = active.length;
  if (!n) return null;
  const names = active.map((s) => `"${s.title}"${s.status === 'awaiting-approval' ? ' (waiting for your approval)' : ''}`).join(', ');
  const them = n === 1 ? 'it' : 'them';
  return `${n} chat${n === 1 ? ' is' : 's are'} running: ${names}. Stop ${them} first, or confirm cancelling ${them} (--force on the command line).`;
}

const forced = async (c: Context) => (await c.req.json<{ force?: unknown }>().catch(() => ({ force: undefined }))).force === true;

export function lifecycleRoutes(deps: LifecycleDeps): Hono {
  const { config } = deps;
  const app = new Hono();
  const fresh = deps.checks ?? (() => runChecks({ config, root: REPO_ROOT, ...machineProbes(config), models: deps.models(), providers: deps.providers?.(), bridge: deps.bridge, running: true }));
  // Each run starts several version probes; the checklist asks on every Home visit.
  let cached: { at: number; value: Promise<CheckResult[]> } | null = null;

  app.get('/api/lifecycle/checks', async (c) => {
    if (!cached || c.req.query('fresh') === '1' || Date.now() - cached.at > config.toolchainCacheMs) cached = { at: Date.now(), value: fresh() };
    const checks = await cached.value;
    return c.json({ checks, steps: deps.steps(), checkedAt: new Date(cached.at).toISOString() } satisfies LifecycleChecksResponse);
  });

  app.post('/api/lifecycle/stop', async (c) => {
    if (!allowedHost(c.req.header('host'), config.port)) throw new HttpError('ERZA can be stopped only on this computer.', 403);
    if (!deps.shutdown) throw new HttpError('This bridge cannot be stopped from here.', 409);
    const active = deps.running();
    const busy = busyMessage(active);
    if (busy && !(await forced(c))) throw new HttpError(busy, 409);
    const running = active.length;
    deps.audit({ actor: 'person', area: 'lifecycle', action: 'stop requested', detail: running ? `${running} running session(s) cancelled` : 'no session running', outcome: 'allowed' });
    const shutdown = deps.shutdown;
    setImmediate(() => shutdown('stop requested'));
    return c.json({ stopping: true, running } satisfies StopResponse, 202);
  });

  app.post('/api/lifecycle/structured-dump', async (c) => {
    if (!allowedHost(c.req.header('host'), config.port) || viaRemote(c, config)) throw new HttpError('The database is dumped only on this computer.', 403);
    const dump = await deps.structuredDump?.() ?? null;
    return c.json({ dump: dump ? Buffer.from(dump).toString('base64') : null });
  });

  app.get('/api/lifecycle/version', async (c) => {
    if (!deps.version) throw new HttpError('This bridge does not compare its version.', 404);
    return c.json(await deps.version.status(c.req.query('fresh') === '1') satisfies VersionStatus);
  });

  const begin = (kind: UpdateKind) => async (c: Context) => {
    const done = kind === 'update' ? 'updated' : 'restarted';
    if (!allowedHost(c.req.header('host'), config.port)) throw new HttpError(`ERZA can be ${done} only on this computer.`, 403);
    if (!deps.updater) throw new HttpError(`This bridge cannot be ${done} from here.`, 409);
    const force = await forced(c);
    try {
      const progress = await deps.updater.begin(kind, force);
      deps.audit({ actor: 'person', area: 'lifecycle', action: `${kind} requested`, detail: progress.outcome === 'nothing' ? 'nothing newer in the folder' : force ? 'running sessions cancelled if any' : 'no session running', outcome: 'allowed' });
      return c.json(progress, progress.outcome === 'nothing' ? 200 : 202);
    } catch (e) {
      if (e instanceof HttpError) deps.audit({ actor: 'person', area: 'lifecycle', action: `${kind} refused`, detail: e.message, outcome: 'denied' });
      throw e;
    }
  };
  app.post('/api/lifecycle/update', begin('update'));
  app.post('/api/lifecycle/restart', begin('restart'));
  app.get('/api/lifecycle/update', (c) => {
    const progress = deps.updater?.progress();
    if (!progress) throw new HttpError('No update or restart has run since ERZA started.', 404);
    return c.json(progress);
  });

  return app;
}
