import { PERMIT_PREFIX } from '../../permissions/permit.ts';
import type { ValidationIssue, WorkflowNode, WorkflowDefinition, WorkflowVersion } from '../../../../../../contracts/workflows.ts';
import { validateWorkflow } from '../../validate.ts';
import { attempt, message } from '../attempts.ts';
import { evaluatorFor } from '../conditions.ts';
import { Driver } from '../driver.ts';
import { readEvents, readState } from '../read-model.ts';
import type { ExpressionLanguage } from '../../expression/port.ts';
import { TERMINAL, type CompiledWorkflow, type EngineEvent, type EngineLimits, type EnginePort, type InterruptDecision, type RunId, type RunOptions, type RunState, type RuntimeBindings, type AgentResume } from '../port.ts';
import { UNKNOWN_SPEND, type Commit, type InterruptRow, type RunRow, type RunStore, type StepRow } from '../run-store.ts';
import { follow, Graph, initialVars, reaching, write, type Parked, type Vars } from '../graph.ts';
import { mainExit } from '../disabled.ts';
import { errorPayload, routeError } from '../error-payload.ts';
import { dynamicWake } from '../dynamic-wake.ts';
import { wakes } from '../waits.ts';
import { APP_EXECUTORS } from '../executors.ts';
import { costOf, decide, tokensOf, isIdempotent, type Outcome } from '../steps.ts';

const errorRoute = (node: WorkflowNode): string | null => (node.onError === 'continue' ? 'next' : typeof node.onError === 'object' ? node.onError.route : null);
const BILLED = new Set(['model', 'runtime', 'agent']);
// The workflow's own wait, never above the configured maximum; absent uses the configured default.
const approvalWait = (minutes: number | undefined, l: EngineLimits): { approvalWaitMs?: number } => {
  const ms = minutes === undefined ? l.approvalWaitMs : minutes * 60_000;
  return ms === undefined ? {} : { approvalWaitMs: Math.min(ms, l.approvalWaitMaxMs ?? ms) };
};
const named = (nodeId: string, text: string) => (text.startsWith(`${nodeId}: `) ? text : `${nodeId}: ${text}`);

export type OwnRunnerLimits = EngineLimits;
export interface OwnRunnerDeps { runs: RunStore; lang: ExpressionLanguage; limits: OwnRunnerLimits; projectPath?: (projectId: string) => string | null }

// ERZA's own runner: nodes are followed one at a time, and every move is committed to the run's rows before the next, so a restart continues from them.
export class OwnRunner implements EnginePort {
  readonly id: string = 'own';
  private readonly runs: RunStore;
  private readonly lang: ExpressionLanguage;
  private readonly limits: OwnRunnerLimits;
  private readonly projectPath: OwnRunnerDeps['projectPath'];
  private readonly compiled = new Map<string, CompiledWorkflow>();
  private readonly driver: Driver;
  private readonly evaluate: ReturnType<typeof evaluatorFor>;

  constructor(deps: OwnRunnerDeps) {
    this.runs = deps.runs; this.lang = deps.lang; this.limits = deps.limits; this.projectPath = deps.projectPath;
    this.evaluate = evaluatorFor(deps.lang, deps.limits.expressionSteps);
    this.driver = new Driver({ runs: deps.runs, leaseMs: deps.limits.leaseMs, ...(deps.limits.maxDrivers ? { maxDrivers: deps.limits.maxDrivers } : {}), work: (id, ctl) => this.loop(id, ctl), more: (id) => this.hasWork(id) });
  }

  validate(def: WorkflowDefinition): ValidationIssue[] { return validateWorkflow(def, this.lang).issues; }

  async compile(version: WorkflowVersion, bindings: RuntimeBindings): Promise<CompiledWorkflow> {
    const held = this.compiled.get(version.id);
    if (held) return held;
    const errors = this.validate(version.definition).filter((i) => i.level === 'error');
    if (errors.length) throw new Error(`Version ${version.number} does not validate: ${errors[0].message}`);
    const compiled: CompiledWorkflow = { workflowId: version.workflowId, versionId: version.id, adapter: this.id, definition: version.definition, bindings };
    this.compiled.set(version.id, compiled);
    return compiled;
  }

  async start(compiled: CompiledWorkflow, input: unknown, opts: RunOptions): Promise<RunId> {
    const { id, created } = await this.runs.create({ workflowId: compiled.workflowId, versionId: compiled.versionId, adapter: this.id, input, opts });
    if (created) this.driver.kick(id);
    return id;
  }

  async resume(runId: RunId, _decision: InterruptDecision): Promise<void> { await this.recover(runId); }

  async recover(runId: RunId): Promise<void> {
    const run = await this.runs.get(runId);
    if (!run) throw new Error('No such run.');
    if (!this.compiled.has(run.versionId)) throw new Error('The version of this run is not compiled in this process.');
    this.driver.kick(runId);
  }

  async cancel(runId: RunId, reason: string): Promise<void> {
    await this.runs.cancel(runId, reason);
    this.driver.abort(runId);
  }

  state(runId: RunId): Promise<RunState> { return readState(this.runs, runId, this.limits.stateSteps); }

  events(runId: RunId, fromSeq: number): AsyncIterable<EngineEvent> { return readEvents(this.runs, runId, fromSeq, this.limits.eventPage); }

  idle(): Promise<void> { return this.driver.idle(); }

  private async hasWork(id: string): Promise<boolean> {
    const run = await this.runs.get(id);
    if (!run || TERMINAL.includes(run.status)) return false;
    const vars = run.vars as Partial<Vars>;
    if (run.status === 'pending' || vars.frontier?.length) return true;
    for (const [interruptId, parked] of Object.entries(vars.parked ?? {})) {
      const row = await this.runs.interrupt(interruptId);
      if (!row) continue;
      if (row.interrupt.waits) { if ((row.state === 'open' || (row.interrupt.waits.kind === 'event' && row.state === 'answering')) && await this.ended(row, parked)) return true; }
      else if (row.state === 'answering' || row.state === 'answered') return true;
    }
    return false;
  }

  private async ended(row: InterruptRow, parked: Parked): Promise<{ outcome: Outcome } | { error: string } | null> {
    const waits = row.interrupt.waits!;
    const run = await this.runs.get(row.runId);
    const compiled = run && this.compiled.get(run.versionId);
    if (!compiled) return null;
    if (waits.kind === 'children' || waits.kind === 'event') return dynamicWake(this.runs, new Graph(compiled.definition).node(parked.node), waits, row, parked);
    const child = waits.kind === 'run' ? await this.runs.get(waits.runId) : null;
    return wakes(new Graph(compiled.definition).node(parked.node), waits, { dueAt: row.dueAt, now: Date.now(), child: child && { status: child.status, output: child.output, failure: child.failure } });
  }

  private async fail(id: string, failure: string): Promise<void> { await this.runs.commit(id, { finish: { status: 'failed', failure } }); }

  private async loop(id: string, ctl: AbortController): Promise<void> {
    let recovering = true;
    for (;;) {
      if (ctl.signal.aborted) return;
      const run = await this.runs.get(id);
      if (!run || TERMINAL.includes(run.status)) return;
      const compiled = this.compiled.get(run.versionId);
      if (!compiled) return;
      const graph = new Graph(compiled.definition);
      let vars = run.vars as Vars;
      if (run.status === 'pending') {
        vars = { ...initialVars(compiled.definition), ...((run.vars as Partial<Vars>).stopAfter ? { stopAfter: (run.vars as Vars).stopAfter } : {}) };
        if (!(await this.runs.commit(id, { status: 'running', vars, events: [{ kind: 'run-started' }] }))) return;
      }
      const absorbed = await this.absorb(id, graph, vars);
      if (absorbed === null) return;
      if (vars.stopAfter) { const reach = reaching(compiled.definition, vars.stopAfter); vars.frontier = vars.frontier.filter((a) => reach.has(a.node)); }
      if (!vars.frontier.length) {
        if (Object.keys(vars.parked).length) { if (run.status !== 'waiting') await this.runs.commit(id, { status: 'waiting' }); return; }
        await this.runs.commit(id, { finish: { status: 'finished', output: vars.values } });
        return;
      }
      if (run.status === 'waiting' && !absorbed) await this.runs.commit(id, { status: 'running' });
      const left = recovering ? await this.runs.stepAt(id, vars.visits + 1, 'running') : null;
      recovering = false;
      if (!(await this.step(run, graph, compiled, vars, ctl, left))) return;
    }
  }

  // An approval answered since the last look, a wait that ended, continues its branch. Null: the run ended meanwhile.
  private async absorb(id: string, graph: Graph, vars: Vars): Promise<boolean | null> {
    const steps: NonNullable<Commit['steps']> = [];
    const events: NonNullable<Commit['events']> = [];
    const closeWaits: string[] = [];
    for (const [interruptId, parked] of Object.entries(vars.parked)) {
      const row = await this.runs.interrupt(interruptId);
      if (!row) continue;
      const node = graph.node(parked.node);
      let outcome: Outcome;
      if (row.interrupt.waits) {
        if (row.state !== 'open' && !(row.interrupt.waits.kind === 'event' && (row.state === 'answering' || row.state === 'answered'))) continue;
        const w = await this.ended(row, parked);
        if (!w) continue;
        if ('error' in w) {
          const route = node.onError === 'continue' ? 'next' : typeof node.onError === 'object' ? node.onError.route : null;
          if (!route) { await this.fail(id, named(node.id, w.error)); return null; }
          routeError(graph.def, vars, node, errorPayload(node, w.error, 1, this.limits.errorChars, new Date()));
          follow(graph, vars, node.id, route);
          delete vars.parked[interruptId];
          closeWaits.push(interruptId);
          steps.push({ visit: parked.visit, attempt: 1, nodeId: node.id, state: 'failed', error: w.error });
          events.push({ kind: 'node-failed', nodeId: node.id, reason: w.error });
          continue;
        }
        if (parked.state !== undefined) {
          vars.frontier.unshift({ node: parked.node, port: 'in', held: parked.state });
          delete vars.parked[interruptId];
          closeWaits.push(interruptId);
          steps.push({ visit: parked.visit, attempt: 1, nodeId: parked.node, state: 'done' });
          continue;
        }
        outcome = w.outcome;
        closeWaits.push(interruptId);
      } else {
        if (!row.decision || (row.state !== 'answering' && row.state !== 'answered')) continue;
        if (parked.state !== undefined) {
          vars.frontier.unshift({ node: parked.node, port: 'in', resume: { state: parked.state as AgentResume['state'], decision: row.decision } });
          delete vars.parked[interruptId];
          steps.push({ visit: parked.visit, attempt: 1, nodeId: parked.node, state: 'done' });
          continue;
        }
        if (interruptId.startsWith(PERMIT_PREFIX) && row.decision.kind === 'reject' && !graph.edges(parked.node, 'rejected').length) {
          const failure = `${parked.node}: you declined to let this step send data out after text from outside was read, and the workflow has no route for a declined step.`;
          await this.runs.commit(id, { steps: [{ visit: parked.visit, attempt: 1, nodeId: parked.node, state: 'failed', error: failure }], events: [{ kind: 'node-failed', nodeId: parked.node, reason: failure }], finish: { status: 'failed', failure } });
          return null;
        }
        outcome = decide(node, row.decision, interruptId);
      }
      write(graph.def, vars, outcome.writes ?? {});
      if (outcome.requeue) vars.frontier.push({ node: parked.node, port: outcome.requeue }); else follow(graph, vars, parked.node, outcome.port!);
      delete vars.parked[interruptId];
      steps.push({ visit: parked.visit, attempt: 1, nodeId: parked.node, state: 'done' });
      events.push({ kind: 'node-finished', nodeId: parked.node, costUsd: null, ms: 0 });
    }
    if (!steps.length) return false;
    return (await this.runs.commit(id, { status: 'running', vars, steps, events, closeWaits })) ? true : null;
  }

  // One node: attempts with their retry and timeout, then one commit that moves the run on. False when the run should not go on.
  private async step(run: RunRow, graph: Graph, compiled: CompiledWorkflow, vars: Vars, ctl: AbortController, left: StepRow | null): Promise<boolean> {
    const arrival = vars.frontier.shift()!;
    const node = graph.node(arrival.node);
    vars.visits += 1;
    if (vars.visits > this.limits.stepLimit) { await this.fail(run.id, `The run took more than ${this.limits.stepLimit} steps; it was stopped as runaway.`); return false; }
    if (node.disabled) {
      const exit = mainExit(node);
      if (exit) follow(graph, vars, node.id, exit);
      return this.runs.commit(run.id, { vars });
    }
    const exec = APP_EXECUTORS[node.type];
    if (!exec) { await this.fail(run.id, `${node.id}: this engine has no step for "${node.type}".`); return false; }
    if (left && !isIdempotent(exec, node)) {
      const failure = `${node.id}: it was under way when the process stopped and may have run, so it was not repeated.`;
      const route = errorRoute(node);
      const row = { visit: vars.visits, attempt: left.attempt, nodeId: node.id, state: 'failed' as const, error: failure };
      if (!route) { await this.runs.commit(run.id, { steps: [row], finish: { status: 'failed', failure } }); return false; }
      routeError(graph.def, vars, node, errorPayload(node, failure, left.attempt, this.limits.errorChars, new Date()));
      follow(graph, vars, node.id, route);
      return this.runs.commit(run.id, { vars, steps: [row] });
    }
    const visit = vars.visits;
    const started = Date.now();
    let firstAttempt = 1;
    if (left && exec.step && BILLED.has(exec.step)) {
      firstAttempt = left.attempt + 1;
      await this.runs.commit(run.id, { steps: [{ visit, attempt: left.attempt, nodeId: node.id, state: 'failed', error: `${UNKNOWN_SPEND}, so its cost is not known; the step was repeated.` }] });
    }
    const r = await attempt({ runs: this.runs, run, node, exec, port: arrival.port, visit, vars, graph, bindings: compiled.bindings, ctl, ...(arrival.resume ? { resume: arrival.resume } : {}), ...(arrival.held === undefined ? {} : { held: arrival.held }), firstAttempt, stepTimeoutMs: this.limits.stepTimeoutMs, ...approvalWait(compiled.definition.settings?.approvalWaitMinutes, this.limits), ...(this.projectPath ? { projectPath: this.projectPath } : {}), ...(this.limits.expectsScan === undefined ? {} : { expectsScan: this.limits.expectsScan }), ...(this.limits.templateChars === undefined ? {} : { templateChars: this.limits.templateChars }), ...(this.limits.keepOutputChars === undefined ? {} : { keepOutputChars: this.limits.keepOutputChars }), ...(this.limits.tokenFlushMs && this.limits.tokenFlushChars ? { tokenFlush: { ms: this.limits.tokenFlushMs, chars: this.limits.tokenFlushChars } } : {}), evaluator: (v) => this.evaluate(run, v) });
    if (r.stopped) return false;
    const { outcome, work, error, used, handle } = r;
    if (!outcome) {
      const route = errorRoute(node);
      if (!route) { await this.fail(run.id, named(node.id, error)); return false; }
      routeError(graph.def, vars, node, errorPayload(node, error, used, this.limits.errorChars, new Date()));
      follow(graph, vars, node.id, route);
      return this.runs.commit(run.id, { vars });
    }
    write(graph.def, work, outcome.writes ?? {});
    const ms = Date.now() - started;
    if (outcome.park) {
      const { interruptId, interrupt, dueAt, state } = outcome.park;
      work.parked[interruptId] = { node: node.id, visit, ...(state === undefined ? {} : { state }) };
      Object.assign(vars, work);
      return this.runs.commit(run.id, { vars, ...(vars.frontier.length ? {} : { status: 'waiting' as const }), steps: [{ visit, attempt: used, nodeId: node.id, state: 'waiting', ms, costUsd: costOf(outcome), ...tokensOf(outcome) }], interrupts: [{ id: interruptId, nodeId: node.id, interrupt, dueAt }], events: interrupt.waits ? [] : [{ kind: 'interrupt', nodeId: node.id, interrupt }] });
    }
    if (outcome.port) follow(graph, work, node.id, outcome.port, outcome.edges);
    Object.assign(vars, work);
    return this.runs.commit(run.id, { vars, steps: [{ visit, attempt: used, nodeId: node.id, state: 'done', ms, costUsd: costOf(outcome), ...tokensOf(outcome), ...(outcome.writes ? { output: outcome.writes } : {}), ...(handle ? { handle } : {}) }], events: [{ kind: 'node-finished', nodeId: node.id, costUsd: costOf(outcome), ms, ...(outcome.unsure ? { unsure: outcome.unsure } : {}) }] });
  }
}
