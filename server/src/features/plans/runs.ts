import { isActiveSession, type PlanResponse, type PlanRun, type SessionEvent, type SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { shellCommands } from '../evidence/index.ts';
import type { PlanLogRow } from '../routing/index.ts';
import { didWork } from '../schedules/index.ts';
import type { SessionExtras } from '../sessions/index.ts';
import { executorPrompt, plannerPrompt } from './prompts.ts';
import { parsePlanSpec, planProblem } from './spec.ts';

// Supplied by the composition root; the runtime and its modes are chosen there.
export interface PlanDeps {
  config: Config;
  audit: Audit;
  store: Store;
  cancel: (sessionId: string) => boolean;
  root: (projectId: string) => string;
  modeKnown: (mode: string) => boolean;
  protects: (root: string, file: string) => boolean;
  start: (projectId: string, prompt: string, mode: string | undefined, more: SessionExtras) => Promise<SessionRecord>;
  session: (id: string) => SessionRecord | undefined;
  watch: (sessionId: string, listener: (event: SessionEvent) => void) => () => void;
  log: (row: PlanLogRow) => void;
}

const PLANS = 'plans';

const finalText = (r: SessionRecord): string | null => {
  const last = r.events.findLast((e) => e.kind === 'result' && e.turn === r.turn);
  return last?.kind === 'result' ? last.text ?? null : null;
};

// Saved under plans/ in the data folder. A plan a restart cut is marked interrupted and never resumed: its sessions died with the bridge.
export class PlanRuns {
  private readonly deps: PlanDeps;
  private readonly plans = new Map<string, PlanRun>();

  constructor(deps: PlanDeps) {
    this.deps = deps;
    for (const file of deps.store.listJson(PLANS)) {
      let run: PlanRun;
      try { run = deps.store.readJson<PlanRun>(file, null as never); } catch { continue; }
      if (!run?.id) continue;
      this.plans.set(run.id, run);
      if (run.state === 'planning' || run.state === 'running') {
        for (const s of run.steps) if (s.status === 'running') { s.status = 'failed'; s.evidence = 'ERZA restarted while this step ran.'; }
        this.set(run, 'interrupted', 'ERZA restarted while this plan was running. Nothing was resumed; start a new plan if you still want it.');
        this.note(run, 'plan interrupted', run.reason ?? '', 'interrupted');
        this.finish(run);
      }
    }
  }

  view(id: string): PlanResponse { return { plan: this.plans.get(id) ?? null }; }

  async propose(projectId: string, prompt: unknown): Promise<PlanRun> {
    const { config } = this.deps;
    if (!config.planMode) throw new HttpError('Plan mode is off. Set ACC_PLAN_MODE=1 to use it.', 409);
    if (typeof prompt !== 'string' || !prompt.trim()) throw new HttpError('prompt must be the task to plan.');
    if (!this.deps.modeKnown(config.planPlannerMode)) throw new HttpError(`The runtime has no ${config.planPlannerMode} mode, so a planner cannot be kept from changing things.`, 409);
    const task = prompt.trim();
    const planner = await this.deps.start(projectId, plannerPrompt(task, config.planMaxSteps), config.planPlannerMode, { title: 'Plan', effort: { profile: config.planPlannerProfile } });
    const now = new Date().toISOString();
    const run: PlanRun = { id: planner.id, projectId, prompt: task, state: 'planning', reason: null, spec: null, steps: [], createdAt: now, updatedAt: now };
    this.plans.set(run.id, run);
    this.save(run);
    this.note(run, 'plan requested', task.slice(0, config.eventSummaryChars), 'started');
    void this.settled(planner.id).then((record) => this.read(run, record)).catch((e: unknown) => this.set(run, 'failed', `The plan could not be read: ${(e as Error).message}`));
    return run;
  }

  approve(id: string): PlanRun {
    const run = this.waiting(id);
    run.steps = run.spec!.steps.map(() => ({ status: 'pending', sessionIds: [], tries: 0, evidence: null }));
    this.set(run, 'running', null);
    this.note(run, 'plan approved', run.spec!.goal, 'approved');
    void this.execute(run).catch((e: unknown) => this.set(run, 'failed', `The plan stopped: ${(e as Error).message}`));
    return run;
  }

  cancel(id: string): PlanRun {
    const run = this.plans.get(id);
    if (!run) throw new HttpError('ERZA knows no such plan.', 404);
    if (run.state !== 'planning' && run.state !== 'running') throw new HttpError(`This plan is ${run.state}, so there is nothing to cancel.`, 409);
    const live = run.state === 'planning' ? run.id : run.steps.find((s) => s.status === 'running')?.sessionIds.at(-1);
    for (const s of run.steps) if (s.status === 'running') { s.status = 'failed'; s.evidence = 'Cancelled by you.'; }
    this.set(run, 'cancelled', 'Cancelled by you.');
    if (live) this.deps.cancel(live);
    this.note(run, 'plan cancelled', run.spec?.goal ?? run.prompt.slice(0, this.deps.config.eventSummaryChars), 'cancelled');
    this.finish(run);
    return run;
  }

  reject(id: string): PlanRun {
    const run = this.waiting(id);
    this.set(run, 'rejected', null);
    this.note(run, 'plan rejected', run.spec!.goal, 'rejected');
    this.finish(run);
    return run;
  }

  private waiting(id: string): PlanRun {
    const run = this.plans.get(id);
    if (!run) throw new HttpError('ERZA knows no such plan.', 404);
    if (run.state !== 'awaiting-approval') throw new HttpError(`This plan is ${run.state}, not waiting for approval.`, 409);
    return run;
  }

  private read(run: PlanRun, planner: SessionRecord): void {
    if (run.state !== 'planning') return;
    if (planner.status !== 'completed') return this.stop(run, 'failed', `The planner ended ${planner.status}.`);
    const parsed = parsePlanSpec(finalText(planner));
    if ('error' in parsed) return this.stop(run, 'refused', parsed.error);
    const root = this.deps.root(run.projectId);
    const problem = planProblem(parsed.spec, { root, maxSteps: this.deps.config.planMaxSteps, protects: (f) => this.deps.protects(root, f) });
    if (problem) return this.stop(run, 'refused', problem);
    run.spec = parsed.spec;
    this.set(run, 'awaiting-approval', null);
  }

  private async execute(run: PlanRun): Promise<void> {
    const spec = run.spec!;
    for (const [i, step] of spec.steps.entries()) {
      const state = run.steps[i];
      while (state.status !== 'done') {
        state.status = 'running'; state.tries += 1; this.touch(run);
        let record: SessionRecord;
        try {
          const started = await this.deps.start(run.projectId, executorPrompt(spec, i), undefined, { title: `Plan step ${i + 1}: ${step.title}` });
          state.sessionIds.push(started.id);
          this.touch(run);
          if (run.state !== 'running') { this.deps.cancel(started.id); return; }
          record = await this.settled(started.id);
        } catch (error) {
          if (run.state !== 'running') return;
          state.status = 'failed'; state.evidence = (error as Error).message;
          return this.stop(run, 'failed', `Step ${i + 1} could not start: ${state.evidence}`);
        }
        if (run.state !== 'running') return;
        if (record.status === 'completed') { state.status = 'done'; state.evidence = null; this.touch(run); break; }
        state.status = 'failed'; state.evidence = this.evidence(record);
        if (record.status !== 'failed' || didWork(record) || state.tries > this.deps.config.planStepRetries) {
          return this.stop(run, 'failed', `Step ${i + 1} failed (${record.status}) and nothing after it ran. Change the plan and start again.`);
        }
      }
    }
    this.set(run, 'done', null);
    this.finish(run);
  }

  private stop(run: PlanRun, state: 'failed' | 'refused', reason: string): void {
    this.set(run, state, reason);
    this.note(run, state === 'refused' ? 'plan refused' : 'plan stopped', reason, state);
    this.finish(run);
  }

  private set(run: PlanRun, state: PlanRun['state'], reason: string | null): void {
    run.state = state; run.reason = reason;
    this.touch(run);
  }

  private touch(run: PlanRun): void {
    run.updatedAt = new Date().toISOString();
    this.save(run);
  }

  private save(run: PlanRun): void { this.deps.store.writeJson(`${PLANS}/${run.id}.json`, run); }

  private settled(sessionId: string): Promise<SessionRecord> {
    return new Promise((resolve) => {
      const check = () => { const r = this.deps.session(sessionId); if (r && !isActiveSession(r.status)) { unwatch(); resolve(r); } };
      const unwatch = this.deps.watch(sessionId, (e) => { if (e.kind === 'status') check(); });
      check();
    });
  }

  private evidence(r: SessionRecord): string {
    const failed = shellCommands(r.events).filter((c) => c.state === 'failed').slice(-this.deps.config.evidenceShown).map((c) => `failed: ${c.command}`);
    const error = r.events.findLast((e) => e.kind === 'error');
    const said = finalText(r)?.slice(0, this.deps.config.eventSummaryChars);
    return [error?.kind === 'error' ? error.message : null, ...failed, said].filter(Boolean).join('\n');
  }

  private finish(run: PlanRun): void {
    const ids = [run.id, ...run.steps.flatMap((s) => s.sessionIds)];
    const costs = ids.flatMap((id) => this.deps.session(id)?.events.flatMap((e) => (e.kind === 'result' && typeof e.costUsd === 'number' ? [e.costUsd] : [])) ?? []);
    this.deps.log({
      kind: 'plan', at: run.updatedAt, planId: run.id, projectId: run.projectId, outcome: run.state,
      steps: run.spec?.steps.length ?? 0, stepsDone: run.steps.filter((s) => s.status === 'done').length, tries: run.steps.reduce((n, s) => n + s.tries, 0),
      costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null, sessionIds: ids,
    });
  }

  private note(run: PlanRun, action: string, detail: string, outcome: string): void {
    this.deps.audit({ actor: 'person', area: 'plan', action, projectId: run.projectId, sessionId: run.id, detail, outcome });
  }
}
