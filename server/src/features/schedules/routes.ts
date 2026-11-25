import { Hono } from 'hono';
import type { CronPreview, SchedulesResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { cronLatest, cronNextRuns } from './cadence-cron.ts';
import { cadenceGate, cadenceRefusal, scheduleFields } from './input.ts';
import { unattendedDefault, unattendedModes, writesIn } from './modes.ts';
import type { ScheduleEnv, Scheduler } from './runner.ts';
import type { ScheduleFields, StoredSchedule } from './store.ts';
import { NEEDS_TRUST, trustKey } from './trust.ts';
import { scheduleView } from './view.ts';
import { machineZone, zoneProblem } from './zone.ts';

const EDITABLE = ['projectId', 'title', 'prompt', 'providerId', 'mode', 'cadence', 'connections', 'ceiling', 'timeZone', 'job', 'event', 'onlyChanges', 'executor'] as const;

export function scheduleRoutes({ config, scheduler, env, audit = () => {} }: { config: Config; scheduler: Scheduler; env: ScheduleEnv; audit?: Audit }): Hono {
  const app = new Hono();
  const book = scheduler.store;
  const note = (s: Pick<StoredSchedule, 'projectId' | 'title'>, action: string, outcome: string, detail = '') =>
    audit({ actor: 'person', area: 'schedules', action, projectId: s.projectId, detail: detail ? `${s.title}: ${detail}` : s.title, outcome });
  const view = (s: StoredSchedule) => scheduleView(scheduler, s);
  const state = (): SchedulesResponse => ({
    schedules: book.list().map(view).sort((a, b) => a.title.localeCompare(b.title)),
    machineTimeZone: machineZone(),
    providers: env.sessions.adapters().map(({ descriptor: d }) => {
      const modes = unattendedModes(d, env.writes?.(d.id) ?? false).map((m) => m.value);
      return { id: d.id, modes, defaultMode: unattendedDefault(d), writing: modes.filter(writesIn) };
    }),
    limits: {
      titleChars: config.scheduleTitleChars, promptChars: config.promptLimitChars, maxIntervalHours: config.scheduleMaxIntervalHours, minIntervalMinutes: config.scheduleMinIntervalMinutes,
      catchUpMs: config.scheduleCatchUpMs, approvalTimeoutMs: config.approvalTimeoutMs, failureLimit: config.scheduleFailureLimit, concurrency: config.scheduleConcurrency,
      ceiling: { ...config.unattendedCeiling, maxMinutes: config.scheduleMaxMinutes, maxTurns: config.scheduleMaxTurns },
      retryMinutes: config.scheduleRetryMinutes, eventDebounceMs: config.scheduleEventDebounceMs, eventDebounceMaxMs: config.scheduleEventDebounceMaxMs,
    },
  });

  app.get('/api/schedules', (c) => c.json(state()));

  app.post('/api/schedules', async (c) => {
    const fields = scheduleFields(await readBody(c), config, env);
    if (fields.enabled) throw new HttpError(`A new schedule starts turned off. ${NEEDS_TRUST}`, 409);
    const s = book.add(fields);
    note(s, 'schedule created', 'created', `${s.providerId}, mode ${s.mode}, ${s.connections.length} connection(s)`);
    return c.json(state(), 201);
  });

  // A changed cadence or a schedule turned back on owes nothing from before: its slots count from now.
  app.patch('/api/schedules/:id', async (c) => {
    const current = book.require(c.req.param('id'));
    const next: ScheduleFields = scheduleFields(await readBody(c), config, env, current);
    const keepsTrust = current.trust !== null && trustKey(next) === trustKey(current);
    const turningOn = next.enabled && !current.enabled;
    if (turningOn && !keepsTrust) throw new HttpError(NEEDS_TRUST, 409);
    const enabled = next.enabled && keepsTrust;
    const restart = (enabled && !current.enabled) || JSON.stringify(next.cadence) !== JSON.stringify(current.cadence) || next.timeZone !== current.timeZone || JSON.stringify(next.event) !== JSON.stringify(current.event);
    const turningOff = current.enabled && !enabled;
    const timed = next.cadence.kind === 'cron' || next.cadence.kind === 'minutes';
    if (enabled && restart && timed && !byPersonHere(c, config)) throw new HttpError('A cron schedule, or one every few minutes, is turned on or retimed only on this computer, from the ERZA page.', 403);
    const changed = EDITABLE.filter((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]));
    book.update(current.id, {
      ...next, enabled,
      ...(keepsTrust ? {} : { trust: null }),
      ...(restart ? { lastDueAt: restartAnchor(next).toISOString() } : {}),
      ...(restart || turningOff ? { retry: null } : {}),
      ...(turningOn ? { consecutiveFailures: 0, disabledReason: undefined } : {}),
    });
    if (changed.length) note(current, 'schedule edited', keepsTrust ? 'edited' : 'trust cleared', `changed ${changed.join(', ')}`);
    if (turningOn) note(current, 'schedule enabled', 'enabled');
    else if (turningOff) note(current, 'schedule disabled', keepsTrust ? 'paused' : 'needs a manual run', keepsTrust ? 'paused by you' : 'its prompt, runtime, mode, project or connections changed');
    return c.json(state());
  });

  // The builder's preview: the same refusal a save would give, else the next runs.
  app.post('/api/schedules/cron-preview', async (c) => {
    const b = await readBody(c);
    const expr = typeof b.expr === 'string' ? b.expr : '';
    const zone = typeof b.timeZone === 'string' && b.timeZone.trim() ? b.timeZone : machineZone();
    const problem = zoneProblem(zone) ?? cadenceRefusal({ kind: 'cron', expr }, zone, config) ?? cadenceGate({ kind: 'cron', expr }, config, env.registry.get(typeof b.projectId === 'string' ? b.projectId : ''));
    const preview: CronPreview = { problem, next: problem ? [] : cronNextRuns(expr, new Date(), zone, config.scheduleCronPreviewRuns).map((d) => d.toISOString()) };
    return c.json(preview);
  });

  app.delete('/api/schedules/:id', (c) => {
    const s = book.require(c.req.param('id'));
    book.remove(s.id);
    note(s, 'schedule deleted', 'deleted');
    return c.json(state());
  });

  app.post('/api/schedules/:id/run', async (c) => {
    await scheduler.runNow(c.req.param('id'), env);
    return c.json(state(), 202);
  });

  return app;
}

// The latest slot dealt with: a cron schedule anchors on its last cron time, so the minimum gap is measured between real slots.
const restartAnchor = (s: ScheduleFields): Date => (s.cadence.kind === 'cron' ? cronLatest(s.cadence.expr, new Date(), s.timeZone) ?? new Date() : new Date());
