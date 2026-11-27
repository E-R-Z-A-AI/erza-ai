import fs from 'node:fs';
import type { AuditActor, HomeAttention, ProviderDescriptor, RoutingStamp, ScheduleJob, ScheduleOutcome, ScheduleRun } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { DAY_MS, MINUTE_MS } from '../../shared/time.ts';
import { describeEvent, type AppEvent, type EventBus } from '../events/index.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import { taskSpend, type SessionChoice, type SessionExtras, type SessionManager } from '../sessions/index.ts';
import { limitEnds } from '../routing/index.ts';
import { dueSlots, nextDue } from './cadence.ts';
import { cadenceGate, eventGate } from './input.ts';
import { runCeiling } from './ceiling.ts';
import { EventDebounce, hears } from './event-trigger.ts';
import { unattendedModes, WRITING_SCHEDULE_NOTE, writesIn } from './modes.ts';
import { runOutcome } from './outcome.ts';
import { classifyFailure, didWork, retryAt, type Failure } from './retry.ts';
import { ScheduleStore, type Retry, type StoredSchedule } from './store.ts';
import { quietPrompt, resultHash, saysNothingNew } from './quiet.ts';
import { trustKey } from './trust.ts';

export interface ScheduleEnv {
  registry: Pick<ProjectRegistry, 'get'>;
  sessions: SessionManager;
  extras: (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;
  // ERZA's own jobs, run in place of a session; absent where nothing provides them.
  workflowSpend?: (since: string) => Promise<number>;
  jobs?: (job: ScheduleJob, project: ProjectRecord, schedule: { workflowId?: string; id: string; event?: unknown }) => Promise<{ ok: boolean; text: string; skipped?: boolean | 'busy' }>;
  events?: EventBus;
  // Work other features keep on the scheduler's one tick, such as ending an iteration's window.
  onTick?: () => Promise<void>;
  // Whether the executor takes this runtime's unattended runs, and, before a writing run starts, why its sandbox cannot run now (null: it can).
  writes?: (providerId: string) => boolean;
  sandboxProblem?: () => Promise<string | null>;
  // The model and effort routing picks for a schedule that lets it, inside the runtime that passed its manual run; null keeps the run as passed.
  route?: (s: { projectId: string; providerId: string; mode: string; prompt: string }) => Promise<{ model: string; effort?: string; routing: RoutingStamp } | null>;
}

type RunEnd = { sessionId: string | null; startedAt: string; outcome: ScheduleOutcome; text: string; costUsd?: number | null; trial?: string; failure?: Failure; retry?: Retry; event?: string };

const NEVER = new Date(8_640_000_000_000_000);

const RUNTIME_MCP = (runtime: string) => `${runtime} also loaded the MCP servers from its own configuration.`;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Runs owed schedules as ordinary sessions while the bridge runs, flagged unattended so their approvals are denied.
export class Scheduler {
  readonly store: ScheduleStore;
  private readonly config: Config;
  private readonly audit: Audit;
  // Claimed before the first await, so a slow start is never started a second time.
  private readonly starting = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private unsubscribe: (() => void) | null = null;
  private readonly debounce: EventDebounce;
  private ticking = false;
  private stopped = false;
  // The slot each schedule is waiting on for a free run slot, so running out of time is not called "app not running".
  private readonly waiting = new Map<string, string>();
  // Jobs under way, by schedule, with when they started; a job holds no session to look up.
  private readonly jobs = new Map<string, string>();

  constructor(config: Config, store: Store, audit: Audit = () => {}) {
    this.config = config;
    this.audit = audit;
    this.store = new ScheduleStore(config, store);
    this.debounce = new EventDebounce(config.scheduleEventDebounceMs);
  }

  start(env: ScheduleEnv): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(env), this.config.scheduleTickMs);
    this.timer.unref();
    this.unsubscribe = env.events?.on((e) => this.hear(e, env)) ?? null;
    void this.tick(env);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.debounce.clear();
  }

  running(s: StoredSchedule): { sessionId: string | null; startedAt: string } | null {
    if (s.active) return s.active;
    const job = this.jobs.get(s.id);
    if (job) return { sessionId: null, startedAt: job };
    return this.starting.has(s.id) ? { sessionId: null, startedAt: new Date().toISOString() } : null;
  }

  async runNow(id: string, env: ScheduleEnv): Promise<void> {
    const s = this.store.require(id);
    this.settle(env);
    if (this.running(s)) throw new HttpError('The previous run of this schedule is still going.', 409);
    if (this.full(env)) throw new HttpError('Too many runs or sessions are going; try again when one has finished.', 429);
    await this.launch(s, env, true);
  }

  // A launch still awaiting its context finds its schedule gone and starts nothing.
  forgetProject(projectId: string): void {
    for (const s of this.store.removeProject(projectId)) {
      this.starting.delete(s.id);
      this.note(s, 'schedule deleted', 'project removed', `${s.title}: its project was removed`);
    }
  }

  forgetWorkflow(workflowId: string): void {
    for (const s of this.store.removeWorkflow(workflowId)) {
      this.starting.delete(s.id);
      this.note(s, 'schedule deleted', 'workflow deleted', `${s.title}: its workflow was deleted`);
    }
  }

  attention(registry: Pick<ProjectRegistry, 'get'>): HomeAttention[] {
    return this.store.list().filter((s) => s.disabledReason).map((s) => ({
      projectId: s.projectId, projectName: registry.get(s.projectId)?.name ?? 'A removed project',
      severity: 'warning', area: 'schedule', text: `The schedule "${s.title}" was turned off: ${s.disabledReason}`,
    }));
  }

  hear(e: AppEvent, env: ScheduleEnv): void {
    for (const s of this.store.list()) {
      if (s.enabled && s.trust && hears(s, e)) this.debounce.hit(s, () => void this.fire(s.id, e, env));
    }
  }

  private async fire(id: string, e: AppEvent, env: ScheduleEnv): Promise<void> {
    const s = this.store.get(id);
    if (!s?.enabled || !s.trust || !s.event) return;
    const why = describeEvent(e);
    try {
      if (this.running(s)) { this.record(s, 'skipped-busy', `Skipped: the previous run was still going. Event: ${why}.`, {}, why); return; }
      if (this.full(env)) { this.record(s, 'skipped-busy', `Skipped: no free run slot. Event: ${why}.`, {}, why); return; }
      const off = eventGate(s.event, this.config, env.registry.get(s.projectId));
      if (off) { this.record(s, 'skipped-off', `Skipped: ${off}`, {}, why); return; }
      await this.launch(s, env, false, undefined, why);
    } catch (error) {
      console.warn(`Schedules: ${s.title}: ${message(error)}`);
    }
  }

  async tick(env: ScheduleEnv): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.settle(env);
      await env.onTick?.().catch(() => {});
      const now = new Date();
      for (const s of this.store.list()) {
        // Deleted or replaced while an earlier launch in this tick awaited its context.
        if (this.stopped) break;
        if (this.store.get(s.id) !== s) continue;
        try {
          if (!s.enabled || !s.trust) continue;
          const due = s.event ? null : dueSlots(s.cadence, new Date(s.lastDueAt ?? s.createdAt), now, s.timeZone, this.cronCap());
          // A switched-off kind or a project that has not opted in starts nothing; its slots pass, so nothing piles up for later.
          const off = s.event ? null : cadenceGate(s.cadence, this.config, env.registry.get(s.projectId));
          if (off) { if (due) this.record(s, 'skipped-off', `Skipped: ${off}`, { lastDueAt: due.latest.toISOString(), retry: null }); continue; }
          // The scheduled run is the next try: nothing new was learned, so nothing is counted against the schedule.
          const owed = s.retry && due ? { attempt: s.retry.attempt, reason: s.retry.reason } : undefined;
          if (!owed && s.retry) {
            if (Date.parse(s.retry.at) <= now.getTime() && !this.running(s) && !this.full(env)) {
              const { attempt, reason } = s.retry;
              this.store.update(s.id, { retry: null });
              await this.launch(s, env, false, { attempt, reason });
            }
            continue;
          }
          if (!due) continue;
          const gapMs = this.config.scheduleMinIntervalMinutes * MINUTE_MS;
          if (s.cadence.kind === 'cron' && s.lastDueAt && due.latest.getTime() - Date.parse(s.lastDueAt) < gapMs) {
            this.record(s, 'limited', `Skipped: its cron time came less than ${this.config.scheduleMinIntervalMinutes} minutes after the last one (ACC_SCHEDULE_MIN_INTERVAL_MINUTES).`, { lastDueAt: due.latest.toISOString() });
            continue;
          }
          const fresh = now.getTime() - due.latest.getTime() <= this.config.scheduleCatchUpMs;
          const lastDueAt = due.latest.toISOString();
          const skipped = due.count - (fresh ? 1 : 0);
          const missed = skipped > 0 ? `${skipped === 1 ? 'A run was' : `${skipped} runs were`} missed while the app was not running.` : '';
          const waited = this.waiting.get(s.id);
          this.waiting.delete(s.id);
          if (!fresh) { this.record(s, 'missed', waited ? 'Skipped: no free run slot in time.' : missed, { lastDueAt }); continue; }
          if (this.running(s)) { this.record(s, 'skipped-busy', `Skipped: the previous run was still going. ${missed}`.trim(), { lastDueAt }); continue; }
          // Left owed, not logged: it runs on a later tick if a slot frees within the catch-up window, else counts as missed.
          if (this.full(env)) { this.waiting.set(s.id, lastDueAt); continue; }
          if (missed) this.record(s, 'missed', missed);
          this.store.update(s.id, { lastDueAt, ...(owed ? { retry: null } : {}) });
          await this.launch(s, env, false, owed);
        } catch (error) {
          // One schedule that cannot be read must not hold back the ones after it.
          console.warn(`Schedules: ${s.title}: ${message(error)}`);
        }
      }
    } catch (error) {
      console.warn(`Schedules: ${message(error)}`);
    } finally {
      this.ticking = false;
    }
  }

  // From the sessions themselves, so a schedule that runs more often than its history keeps is still counted.
  private async spentToday(env: ScheduleEnv, workflows = false): Promise<number> {
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const sessions = env.sessions.list().filter((r) => r.scheduleId && r.createdAt >= since)
      .reduce((sum, r) => { const record = env.sessions.get(r.id); return sum + (record ? taskSpend([record]).costUsd ?? 0 : 0); }, 0);
    if (!workflows) return sessions;
    if (!env.workflowSpend) throw new Error('no spend lookup is wired');
    return sessions + await env.workflowSpend(since);
  }

  // Enough cron slots to cover the catch-up window at the smallest allowed gap, plus the one before it.
  private cronCap(): number {
    return Math.ceil(this.config.scheduleCatchUpMs / (this.config.scheduleMinIntervalMinutes * MINUTE_MS)) + 1;
  }

  private full(env: ScheduleEnv): boolean {
    const active = this.store.list().filter((s) => this.running(s)).length;
    return active >= this.config.scheduleConcurrency || env.sessions.activeCount() >= this.config.maxRunningSessions;
  }

  private async launch(s: StoredSchedule, env: ScheduleEnv, manual = false, retry?: Retry, event?: string): Promise<void> {
    if (this.stopped) return;
    this.starting.add(s.id);
    const startedAt = new Date().toISOString();
    try {
      const project = env.registry.get(s.projectId);
      if (!project || !fs.existsSync(project.path)) throw new Error('The project is no longer registered or its folder is gone.');
      const cap = this.config.scheduleBudgetUsdPerDay;
      if (s.job) {
        if (!env.jobs) throw new Error('This bridge runs no jobs.');
        if (cap && !manual && s.job === 'workflow') {
          let spent: number;
          try { spent = await this.spentToday(env, true); } catch (error) { this.record(s, 'limited', `Not started: the spend of the last 24 hours could not be checked (${message(error)}), so the daily limit could not be applied. Run now still works.`); return; }
          if (spent >= cap) { this.record(s, 'limited', `Not started: scheduled runs spent $${spent.toFixed(2)} in the last 24 hours, at or past the $${cap} a day set in Settings. Run now still works.`); return; }
        }
        this.note(s, 'run started', manual ? 'run now' : event ? 'on event' : 'on schedule', event ? `${s.title} (${event})` : s.title, manual ? 'person' : 'app');
        this.jobs.set(s.id, startedAt);
        const trial = manual ? { trial: trustKey(s) } : {};
        this.store.update(s.id, { active: { sessionId: null, startedAt, ...trial, ...(event ? { event } : {}) } });
        void env.jobs(s.job, project, s).catch((e: unknown) => ({ ok: false, text: message(e) }))
          .then((done) => this.finish(s, { sessionId: null, startedAt, outcome: done.ok ? 'passed' : 'skipped' in done && done.skipped ? (done.skipped === 'busy' ? 'skipped-busy' : 'skipped-off') : 'failed', text: done.text, ...trial, ...(event ? { event } : {}) }))
          .catch((e: unknown) => console.warn(`Schedules: ${s.title}: the run could not be recorded: ${message(e)}`))
          .finally(() => this.jobs.delete(s.id));
        return;
      }
      const spent = cap && !manual ? await this.spentToday(env) : 0;
      if (cap && spent >= cap) { this.record(s, 'limited', `Not started: scheduled runs spent $${spent.toFixed(2)} in the last 24 hours, at or past the $${cap} a day set in Settings. Run now still works.`); return; }
      const descriptor = env.sessions.descriptor(s.providerId);
      if (!descriptor) throw new Error(`The runtime '${s.providerId}' is not available in this bridge.`);
      const modes = unattendedModes(descriptor, env.writes?.(descriptor.id) ?? false);
      if (!modes.some((m) => m.value === s.mode)) throw new Error(`A scheduled run may no longer use the mode '${s.mode}'; it may use ${modes.map((m) => m.value).join(' or ') || 'no mode of this runtime'}. ${WRITING_SCHEDULE_NOTE} Edit the schedule.`);
      if (writesIn(s.mode)) {
        const problem = env.sandboxProblem ? await env.sandboxProblem() : 'no sandbox check is wired';
        if (problem) throw new Error(`This run writes, and the executor's sandbox cannot run now: ${problem}`);
      }
      const extras = await env.extras(project, descriptor, { prompt: this.promptOf(s), mcp: s.connections, unattended: true });
      if (this.store.get(s.id) !== s) { await extras.release?.(); return; }
      const routed = s.executor === 'auto-model' && env.route ? await env.route({ projectId: s.projectId, providerId: s.providerId, mode: s.mode, prompt: this.promptOf(s) }).catch(() => null) : null;
      let record;
      try { record = env.sessions.create(project, s.providerId, this.promptOf(s), s.mode, { ...extras, ...(routed ? { model: routed.model, routing: routed.routing, ...(routed.effort ? { effort: { profile: routed.effort } } : {}) } : {}), title: `Scheduled: ${s.title}`, unattended: true, scheduleId: s.id, actor: manual ? 'person' : 'app', ceiling: runCeiling(s.ceiling, this.config) }); } catch (error) { await extras.release?.(); throw error; }
      this.store.update(s.id, { active: { sessionId: record.id, startedAt, ...(manual ? { trial: trustKey(s) } : {}), ...(retry ? { retry } : {}), ...(event ? { event } : {}) } });
      const runtimeMcp = record.capabilities?.runtimeMcp ? ` ${RUNTIME_MCP(descriptor.name)}` : '';
      this.note(s, 'run started', manual ? 'run now' : retry ? 'trying again' : event ? 'on event' : 'on schedule', `${s.title}${event ? ` (${event})` : ''}${retry ? ` (try ${retry.attempt} after ${retry.reason})` : ''}${runtimeMcp}`, manual ? 'person' : 'app', record.id);
    } catch (error) {
      this.finish(s, { sessionId: null, startedAt, outcome: 'failed', text: message(error), ...(retry ? { retry } : {}), ...(event ? { event } : {}) });
    } finally {
      this.starting.delete(s.id);
    }
  }

  // Runs end on the next tick after their session does; a run cut short by a restart ends at the first tick after it.
  private settle(env: ScheduleEnv): void {
    for (const s of this.store.list()) {
      if (!s.active) continue;
      if (s.active.sessionId === null) {
        // A job lives only in this process, so one still on disk but not running here was cut off by a stop.
        if (!this.jobs.has(s.id)) this.finish(s, { sessionId: null, startedAt: s.active.startedAt, outcome: 'cancelled', text: 'The app stopped while the job ran.', trial: s.active.trial });
        continue;
      }
      const record = env.sessions.get(s.active.sessionId);
      if (record && env.sessions.isActive(record.id)) continue;
      const { outcome, text } = record ? runOutcome(record) : { outcome: 'failed' as const, text: 'The session of this run can no longer be found.' };
      const found = record && outcome === 'failed' ? classifyFailure(text) : null;
      // A blip after the agent began is not tried again: a second run could repeat what the first already did.
      const failure = found?.kind === 'transient' && didWork(record!) ? null : found;
      // First, so the summary limit never cuts it off.
      const warning = record?.capabilities?.runtimeMcp ? `${RUNTIME_MCP(env.sessions.descriptor(s.providerId)?.name ?? s.providerId)} ` : '';
      this.finish(s, { sessionId: s.active.sessionId, startedAt: s.active.startedAt, costUsd: record ? taskSpend([record]).costUsd : null, outcome: found?.kind === 'limit' ? 'limited' : outcome, text: `${warning}${text}`, trial: s.active.trial, failure, retry: s.active.retry, event: s.active.event });
    }
  }

  private promptOf(s: StoredSchedule): string {
    return s.onlyChanges ? quietPrompt(s.prompt, this.config.scheduleNothingNewMarker) : s.prompt;
  }

  // A manual run always reports; a failure, limit or change never counts as nothing new.
  private quieted(s: StoredSchedule, run: RunEnd): { run: RunEnd; hash?: string } {
    if (!s.onlyChanges || run.outcome !== 'passed' || run.trial) return { run };
    const hash = resultHash(run.text);
    if (saysNothingNew(run.text, this.config.scheduleNothingNewMarker) || hash === s.lastResultHash) return { run: { ...run, outcome: 'nothing-new' } };
    return { run, hash };
  }

  private finish(s: StoredSchedule, ended: RunEnd): void {
    if (this.store.get(s.id) !== s) return;
    const { run, hash } = this.quieted(s, ended);
    const tries = this.config.scheduleRetryMinutes;
    const done = run.retry?.attempt ?? 0;
    // A manual run has the person there to press Run now again.
    const blip = run.outcome === 'failed' && !run.trial && run.failure?.kind === 'transient' ? run.failure.reason : null;
    const again = blip ? retryAt(done, tries, new Date(), s.event ? NEVER : nextDue(s.cadence, new Date(s.lastDueAt ?? s.createdAt), s.timeZone)) : null;
    const failures = again ? s.consecutiveFailures : run.outcome === 'failed' ? s.consecutiveFailures + 1 : run.outcome === 'passed' || run.outcome === 'nothing-new' ? 0 : s.consecutiveFailures;
    const limit = run.failure?.kind === 'limit' ? run.failure : null;
    const ends = limit ? limitEnds(run.text, new Date()) : null;
    const text = limit ? `The provider's usage limit was reached, so it is not tried again${limit.until ? ` (${limit.until})` : ends ? ` (until ${ends.toISOString()})` : ''}. Switching to another agent is yours to decide. ${run.text}` : run.text;
    const most = this.config.scheduleFailureLimit;
    const off = failures >= most && s.enabled;
    const trust = run.outcome === 'passed' && (run.sessionId || s.job) && run.trial === trustKey(s) ? { at: new Date().toISOString(), sessionId: run.sessionId ?? '' } : null;
    const disabledReason = `${most} runs failed in a row. The last one said: ${text.slice(0, this.config.scheduleSummaryChars)}`;
    const extra = { ...(run.retry ? { retry: { ...run.retry, of: tries.length } } : {}), ...(again ? { retryAt: again.toISOString() } : {}) };
    this.store.log(s.id, { ...this.row(s, run.outcome, text, run.startedAt, run.sessionId, run.event), ...(typeof run.costUsd === 'number' ? { costUsd: run.costUsd } : {}), ...extra }, {
      active: null, consecutiveFailures: failures, retry: again && blip ? { at: again.toISOString(), attempt: done + 1, reason: blip } : null,
      ...(off ? { enabled: false, disabledReason } : {}),
      ...(trust ? { trust } : {}),
      ...(hash ? { lastResultHash: hash } : {}),
    });
    this.note(s, 'run finished', run.outcome, `${s.title}${trust ? ' (passed by hand, so it may now be turned on)' : ''}${again ? ` (trying again after ${blip}, ${done + 1} of ${tries.length})` : ''}: ${text}`, 'app', run.sessionId ?? undefined);
    if (off) this.note(s, 'schedule disabled', 'failed repeatedly', `${s.title}: ${disabledReason}`);
  }

  private record(s: StoredSchedule, outcome: ScheduleOutcome, text: string, patch: Partial<StoredSchedule> = {}, event?: string): void {
    this.store.log(s.id, this.row(s, outcome, text, new Date().toISOString(), null, event), patch);
    this.note(s, outcome === 'missed' ? 'run missed' : 'run skipped', outcome, `${s.title}: ${text}`);
  }

  private note(s: StoredSchedule, action: string, outcome: string, detail: string, actor: AuditActor = 'app', sessionId?: string): void {
    this.audit({ actor, area: 'schedules', action, projectId: s.projectId, ...(sessionId ? { sessionId } : {}), detail, outcome });
  }

  private row(s: StoredSchedule, outcome: ScheduleOutcome, text: string, startedAt: string, sessionId: string | null, event?: string): ScheduleRun {
    return { scheduleId: s.id, sessionId, startedAt, endedAt: new Date().toISOString(), outcome, summary: text.slice(0, this.config.scheduleSummaryChars), ...(event ? { event } : {}) };
  }
}
