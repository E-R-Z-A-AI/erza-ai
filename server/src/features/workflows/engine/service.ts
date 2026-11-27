import type { WorkflowVersion } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import { isUniqueViolation } from '../../../shared/infrastructure/database/index.ts';
import type { Actor, Scope } from '../../access/index.ts';
import { TERMINAL, type PolicyTier, type CompiledWorkflow, type EngineEvent, type EnginePort, type InterruptAnswer, type RunId, type RunItemFacts, type RunState, type RuntimeBindings, type TriggerRef } from './port.ts';
import type { GrantStore } from './grant-store.ts';
import { openCardRun, openRootRun } from './open-runs.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { ReservedRun, RunRow, RunStore, RunSummaryRow } from './run-store.ts';

export interface VersionSource {
  workflow(id: string): Promise<{ scope: { kind: string; id: string }; publishedVersionId: string | null }>;
  version(workflowId: string, versionId: string): Promise<WorkflowVersion>;
}
export interface RunServiceDeps {
  runs: RunStore;
  engine: EnginePort;
  versions: VersionSource;
  bindings: RuntimeBindings;
  grants?: Pick<GrantStore, 'grant'>;
  mayRunAs: (actor: Actor, runAs: string) => boolean;
  // The policy tier shown beside who a run acts as; unset: open.
  policyTier?: (run: { scope: Scope; projectId: string | null }) => Promise<PolicyTier>;
  eventPage: number;
  // Finished runs older than this many days are deleted in the sweep; 0 keeps every run.
  retention?: { days: number; batch: number; everyMs?: number };
  // Every engine this ERZA still has; a run of any other came from an engine that is gone. Unset: none is ended for it.
  engines?: readonly string[];
  audit?: Audit;
}
export interface StartRequest { workflowId: string; input: unknown; scope: Scope; actor: Actor; runAs?: string; projectId?: string; idempotencyKey?: string; reserveUsd?: number; trigger?: TriggerRef; parentRunId?: string; parentNodeId?: string; stopAfter?: string; from?: 'node' | 'tool'; item?: RunItemFacts }

const sameScope = (a: { kind: string; id: string }, b: Scope) => a.kind === b.kind && a.id === b.id;
// Client and ERZA workflows are types of the owner's own work, so the owner runs them from their own scope.
const TYPES_OF_OWN = new Set(['client', 'system']);

// The ERZA side of every run: it checks who may do what, owns the approval claim, and only then lets an adapter act.
export class RunService {
  private readonly d: RunServiceDeps;
  private released = false;
  private prunedAt = 0;

  constructor(deps: RunServiceDeps) { this.d = deps; }

  private async compiled(run: Pick<RunRow, 'workflowId' | 'versionId'>): Promise<CompiledWorkflow> {
    return this.d.engine.compile(await this.d.versions.version(run.workflowId, run.versionId), this.d.bindings);
  }

  // Another engine would find none of this run's working state and start it over, repeating steps that already ran.
  private sameEngine(run: Pick<RunRow, 'adapter'>): void {
    if (this.d.engines && !this.d.engines.includes(run.adapter)) throw new HttpError(`This run was started by the ${run.adapter} engine, which is no longer part of ERZA, so it cannot be continued.`, 409, 'engine-gone');
    if (run.adapter !== this.d.engine.id) throw new HttpError(`This run was started by the ${run.adapter} engine and ERZA now runs ${this.d.engine.id}; switch ACC_WORKFLOW_ENGINE back to ${run.adapter} to continue it.`, 409, 'other-engine');
  }

  // A root run is attended only when a person started it by hand; a child inherits it only from a flow step, never from an agent's tool.
  private async attended(r: StartRequest, trigger: TriggerRef): Promise<boolean> {
    if (!r.parentRunId) return trigger.kind === 'manual';
    if (r.from !== 'node') return false;
    return (await this.d.runs.get(r.parentRunId))?.attended === true;
  }

  async start(r: StartRequest): Promise<RunId> {
    if (r.input !== undefined && (r.input === null || typeof r.input !== 'object' || Array.isArray(r.input))) throw new HttpError('input: an object of the workflow\'s inputs.');
    const workflow = await this.d.versions.workflow(r.workflowId);
    // A workflow calling another stays inside its own scope; only the owner starting one directly may reach the other types.
    const reachable = sameScope(workflow.scope, r.scope) || (!r.parentRunId && TYPES_OF_OWN.has(workflow.scope.kind));
    if (!reachable) throw new HttpError('No such workflow.', 404);
    if (!workflow.publishedVersionId) throw new HttpError('This workflow has no published version; publish it before running it.', 409);
    const runAs = r.runAs ?? r.actor.id;
    if (!this.d.mayRunAs(r.actor, runAs)) throw new HttpError(`You may not run a workflow as ${runAs}.`, 403);
    const compiled = await this.compiled({ workflowId: r.workflowId, versionId: workflow.publishedVersionId });
    if (r.stopAfter !== undefined && !compiled.definition.nodes.some((n) => n.id === r.stopAfter)) throw new HttpError(`stopAfter: the workflow has no step "${r.stopAfter}".`);
    const required = (compiled.definition.inputs as { required?: unknown }).required;
    const absent = Array.isArray(required) ? required.filter((k) => typeof k === 'string' && ((r.input as Record<string, unknown> | undefined)?.[k] ?? null) === null) : [];
    if (absent.length) throw new HttpError(`input: this workflow needs ${absent.map((k) => `"${k}"`).join(', ')}.`);
    const projectId = r.projectId ?? compiled.definition.settings?.projectId;
    const single = !r.parentRunId && compiled.definition.settings?.singleRun;
    const refuseOpen = async () => {
      const open = await openRootRun(this.d.runs, r.workflowId, projectId ?? null);
      if (!open) return;
      this.d.audit?.({ actor: 'app', area: 'workflows', action: 'run refused: already open', ...(projectId ? { projectId } : {}), detail: `workflow ${r.workflowId}, open run ${open}`, outcome: 'refused' });
      throw new HttpError('This workflow already has a run going in this project; it starts again when that one ends.', 409, 'run-open', { openRunId: open });
    };
    if (single) await refuseOpen();
    if (r.item?.cardId && !(r.idempotencyKey && await this.d.runs.heldByKey(r.scope, r.idempotencyKey))) await this.admitCard(r.item.cardId, projectId);
    const trigger = r.trigger ?? { kind: 'manual', id: null };
    const attended = await this.attended(r, trigger);
    const item = r.item ?? await this.inheritedItem(r.parentRunId);
    const singleKey = single ? JSON.stringify([r.workflowId, projectId ?? null]) : undefined;
    return this.d.engine.start(compiled, r.input ?? {}, { scope: r.scope, runAs, trigger, attended, ...(singleKey ? { singleKey } : {}), ...(item ? { item } : {}), ...(projectId ? { projectId } : {}), ...(r.idempotencyKey ? { idempotencyKey: r.idempotencyKey } : {}), ...(r.reserveUsd === undefined ? {} : { reserveUsd: r.reserveUsd }), ...(r.parentRunId ? { parentRunId: r.parentRunId } : {}), ...(r.parentNodeId ? { parentNodeId: r.parentNodeId } : {}), ...(r.stopAfter ? { stopAfter: r.stopAfter } : {}) })
      .catch(async (e: unknown) => { if (singleKey && isUniqueViolation(e)) await refuseOpen(); throw e; });
  }

  // A run nested under an item keeps its parallel and write scope, but never its card.
  private async inheritedItem(parentRunId: string | undefined): Promise<RunItemFacts | undefined> {
    const parent = parentRunId ? await this.d.runs.get(parentRunId) : null;
    if (!parent?.item) return undefined;
    const { cardId: _card, ...rest } = parent.item;
    return { ...rest, rootRunId: parent.item.rootRunId ?? parent.id };
  }

  // The limits a person's Start meets, with no override; the unique index on open card runs closes the race.
  private async admitCard(cardId: string, projectId: string | undefined): Promise<void> {
    const admit = this.d.bindings.project?.admit;
    if (!projectId || !admit) throw new HttpError('A run on a board card needs its project and the board.', 409);
    const open = await openCardRun(this.d.runs, cardId);
    if (open) throw new HttpError('This card already has a workflow run going.', 409, 'card-open', { openRunId: open });
    await admit(projectId, cardId);
  }

  async list(scope: Scope, limit: number): Promise<RunRow[]> { return this.d.runs.list(scope, limit); }

  listOf(workflowId: string, scope: Scope, limit: number, after: { startedAt: string; id: string } | null): Promise<{ rows: RunSummaryRow[]; more: boolean }> { return this.d.runs.listOf(workflowId, scope, limit, after); }

  reservedSpend(scope: Scope, since: string, projectId?: string): Promise<number> { return this.d.runs.reservedSpend(scope, since, projectId); }

  scheduledSpend(scope: Scope, since: string): Promise<number> { return this.d.runs.scheduledSpend(scope, since); }

  recentReserved(scope: Scope, limit: number): Promise<ReservedRun[]> { return this.d.runs.recentReserved(scope, limit); }

  async state(runId: RunId, scope: Scope): Promise<RunState> {
    const run = await this.d.runs.inScope(runId, scope);
    return { ...(await this.d.engine.state(runId)), runsAs: { actor: run.runAs, scope: run.scope, policyTier: (await this.d.policyTier?.(run)) ?? 'open' } };
  }

  async events(runId: RunId, scope: Scope, fromSeq: number): Promise<EngineEvent[]> {
    await this.d.runs.inScope(runId, scope);
    const out: EngineEvent[] = [];
    for await (const e of this.d.engine.events(runId, fromSeq)) { out.push(e); if (out.length >= this.d.eventPage) break; }
    return out;
  }

  // The claim is ERZA's: a second answer is refused here, before any adapter is asked to resume.
  async answer(runId: RunId, scope: Scope, interruptId: string, kind: InterruptAnswer, value: unknown, actor: Actor): Promise<void> {
    const run = await this.d.runs.inScope(runId, scope);
    const row = await this.d.runs.interrupt(interruptId);
    if (!row || row.runId !== runId) throw new HttpError('No such approval on this run.', 404);
    this.sameEngine(run);
    if (!row.interrupt.allowed.includes(kind)) throw new HttpError(`This approval accepts ${row.interrupt.allowed.join(', ')}; not ${String(kind)}.`);
    const decision = { interruptId, kind, ...(value === undefined ? {} : { value }), by: `${actor.kind}:${actor.id}` };
    if (!(await this.d.runs.claimInterrupt(interruptId, decision))) throw new HttpError('This approval was already answered.', 409, 'already-answered');
    const keep = row.interrupt.remember;
    if (keep?.key && kind === 'approve' && (value as { remember?: boolean } | undefined)?.remember === true) await this.d.grants?.grant({ workflowId: run.workflowId, toolKey: keep.key, by: decision.by, hours: keep.hours });
    try {
      await this.compiled(run);
      await this.d.engine.resume(runId, decision);
      await this.d.runs.settleInterrupt(interruptId, 'answered');
    } catch (e) {
      await this.d.runs.settleInterrupt(interruptId, 'delivery-failed');
      throw new HttpError(`The answer was kept but the run could not continue: ${e instanceof Error ? e.message : String(e)}. Answer again to retry.`, 502, 'delivery-failed');
    }
  }

  // The call of an event a run waits for: the payload is the answer, claimed once like any other.
  async resumeEvent(runId: RunId, interruptId: string, payload: unknown, by: string): Promise<boolean> {
    const run = await this.d.runs.get(runId);
    if (!run || TERMINAL.includes(run.status)) return false;
    if (!(await this.d.runs.claimInterrupt(interruptId, { interruptId, kind: 'answer', value: payload, by }))) return false;
    try {
      await this.compiled(run);
      await this.d.engine.resume(runId, { interruptId, kind: 'answer', value: payload, by });
      await this.d.runs.settleInterrupt(interruptId, 'answered');
    } catch (e) {
      await this.d.runs.settleInterrupt(interruptId, 'delivery-failed');
      throw e;
    }
    return true;
  }

  async cancel(runId: RunId, scope: Scope, reason: string): Promise<void> {
    const run = await this.d.runs.inScope(runId, scope);
    if (TERMINAL.includes(run.status)) throw new HttpError(`This run already ${run.status === 'finished' ? 'finished' : run.status}.`, 409);
    await this.d.engine.cancel(runId, reason);
    await this.cancelBelow(runId, reason);
  }

  private async cancelBelow(runId: RunId, reason: string): Promise<void> {
    for (const child of await this.d.runs.childrenOf(runId)) {
      if (TERMINAL.includes(child.status)) continue;
      await this.d.engine.cancel(child.id, reason).catch(() => {});
      await this.cancelBelow(child.id, reason).catch(() => {});
    }
  }

  // A parent parked on this run goes on now, not at the next sweep.
  // Wakes a parked run to look at its waits again.
  async nudge(runId: RunId): Promise<void> { await this.wake(runId); }

  async childEnded(childId: RunId): Promise<void> {
    const parent = (await this.d.runs.get(childId))?.parentRunId;
    for (const waiter of new Set([...(await this.d.runs.waitersOf(childId)), ...(parent ? [parent] : [])])) await this.wake(waiter);
  }

  private async wake(runId: RunId): Promise<void> {
    try {
      const run = await this.d.runs.get(runId);
      if (!run || TERMINAL.includes(run.status)) return;
      this.sameEngine(run);
      await this.compiled(run);
      await this.d.engine.recover(runId);
    } catch (e) { console.warn(`Run ${runId} could not be woken: ${e instanceof Error ? e.message : String(e)}`); }
  }

  private async prune(keep: RunServiceDeps['retention']): Promise<void> {
    if (!keep || keep.days <= 0 || Date.now() - this.prunedAt < (keep.everyMs ?? 0)) return;
    this.prunedAt = Date.now();
    await this.d.runs.pruneFinished(new Date(Date.now() - keep.days * 86_400_000).toISOString(), keep.batch);
  }

  // Picks up runs no process holds, wakes runs whose wait ended, and settles approvals past their due time; one run's trouble never stops the rest.
  async sweep(): Promise<void> {
    // shortcut: assumes no other process answers on these rows (the folder lock holds that today); server mode needs a claim time.
    if (!this.released) { await this.d.runs.releaseAnswering(); this.released = true; }
    const keep = this.d.retention;
    if (!(await this.d.runs.anyOpen())) { await this.prune(keep); return; }
    if (this.d.engines) {
      for (const run of await this.d.runs.openOf(this.d.engines)) await this.d.runs.commit(run.id, { finish: { status: 'failed', failure: `The ${run.adapter} engine started this run and is no longer part of ERZA, so it could not be continued.` } });
    }
    for (const run of await this.d.runs.orphans()) {
      try { this.sameEngine(run); await this.compiled(run); await this.d.engine.recover(run.id); } catch (e) { console.warn(`Run ${run.id} could not be continued: ${e instanceof Error ? e.message : String(e)}`); }
    }
    await this.prune(keep);
    for (const parent of new Set([...await this.d.runs.waitersOfEnded(), ...await this.d.runs.parentsOfEndedChildren(), ...await this.d.runs.parkedOnAnswered()])) await this.wake(parent);
    for (const due of await this.d.runs.dueInterrupts(Date.now())) {
      if (due.interrupt.waits) { await this.wake(due.runId); continue; }
      if (!(await this.d.runs.expireInterrupt(due.id))) continue;
      const reason = `No answer to "${due.interrupt.question}" before it was due.`;
      await this.d.runs.commit(due.runId, { finish: { status: 'failed', failure: reason } });
      await this.d.engine.cancel(due.runId, reason).catch(() => {});
      await this.cancelBelow(due.runId, reason).catch(() => {});
    }
  }
}
