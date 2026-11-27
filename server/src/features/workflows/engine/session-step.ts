import { isActiveSession, type RoutingStamp, type RunCeiling, type SessionRecord, type TeamSettings } from '../../../../../contracts/api.ts';
import type { SessionPersona } from '../../../../../contracts/personas.ts';
import type { ProjectRecord } from '../../projects/index.ts';
import type { SessionExtras, SessionManager } from '../../sessions/index.ts';
import type { Audit } from '../../../shared/audit.ts';
import { handoffPrompt } from './handoff-prompt.ts';
import { sessionUse } from '../../sessions/index.ts';
import { continueEarlier, costOf, tokensOf, type ContinueDeps, type Tokens } from './continue-step.ts';
import { PARALLEL_WRITE, personaWrites } from '../parallel-writes.ts';
import type { RunItemFacts, RuntimeBindings } from './port.ts';
import type { RunBudget } from './run-budget.ts';

const ANSWER_NUDGE = 'Your turn ended before you answered, most likely because a command cannot run here. Carry on with your file-reading tools only (no shell or terminal commands): read what you still need, then write your complete answer for this step.';

export interface SessionStepDeps {
  sessions: Pick<SessionManager, 'create' | 'get' | 'cancel'> & Partial<Pick<SessionManager, 'continue'>>;
  // A turn that ends with no answer, as some runtimes do right after a tool call, is asked this many more turns for it.
  answerNudges?: number;
  projects: { get(id: string): ProjectRecord | undefined };
  personas: { open(id: string, opts?: { projectId?: string | null }): Promise<{ session: SessionPersona; text: string; profileId: string }> };
  pollMs: number;
  // How long a step waits for a free session slot before it fails; unset, it fails at once.
  slotWaitMs?: number;
  labelChars: number;
  audit?: Audit;
  // A step's session never gets more than its run has left.
  // budget also grants wantUsd (capped to what is left) until release, so siblings cannot each be granted the same remainder.
  spend: { budget(runId: string, nodeId: string, wantUsd?: number | null): Promise<RunBudget>; release?(runId: string, nodeId: string): void; attended: RunCeiling; unattended: RunCeiling };
  // Unattended work that failed as work, not at start: a stronger pick for one retry, or null.
  // A persona set to be routed: the agent and effort to run this step on, or null to keep the persona's own.
  pick?: (w: { personaId: string; profileId: string; projectId: string; text: string; attended: boolean }) => Promise<{ profileId: string; effort?: string; routing: RoutingStamp } | null>;
  retry?: (failed: SessionRecord) => Promise<{ profileId: string; effort?: string; routing: RoutingStamp } | null>;
  // A writing item's own copy, shared by the item's steps (no id or release when reused); absent, parallel writing items are refused.
  // existing: only the copy a writing step already made, else null, so a step that only reads never leaves a copy behind.
  copy?: (r: { runId: string; project: ProjectRecord; item: RunItemFacts; name: string; existing?: boolean }) => Promise<{ cwd: string; id?: string; release?: () => Promise<void> } | null>;
  // A read-only step of a run that merges items: a throwaway copy of the run's branch, so it checks what was merged; null before any item copy.
  // discard: the copy is removed with whatever was written in it, as a runtime that cannot be kept from writing needs.
  runCopy?: (r: { runId: string; project: ProjectRecord; discard?: boolean }) => Promise<{ cwd: string; release: () => Promise<void> } | null>;
  // A copy to write into and throw away: of the item's own copy when it has one, else of the project.
  throwaway?: (r: { runId: string; project: ProjectRecord; item: boolean }) => Promise<{ cwd: string; release: () => Promise<void> }>;
  // Whether this agent can be kept read-only only by running in such a copy.
  copyOnly?: (profileId: string, denies: SessionPersona['denies']) => boolean;
  scopeHolds?: (profileId: string) => boolean;
  // A session of a card's run started: the card goes In progress.
  working?: (projectId: string, cardId: string, sessionId: string, runId: string) => Promise<void>;
  // A step that asks other personas starts its session as a team lead, through the session starter; absent, such a step fails.
  // A step with continueFrom picks up that step's session through this; absent, every step starts fresh.
  earlier?: ContinueDeps['earlier'];
  team?: { start(project: ProjectRecord, profileId: string, prompt: string, more: SessionExtras, team: TeamSettings): Promise<SessionRecord>; spent(leadId: string): number; asksPerStep: number; maxParallel: number; maxTasks: number; git(project: ProjectRecord): boolean };
}

export type SessionStepTeam = SessionStepDeps['team'];

// A runtime step is an ordinary session, started through the session manager so every guard that applies to a chat applies to it.
export function sessionStep({ sessions, projects, personas, pollMs, slotWaitMs = 0, answerNudges = 0, labelChars, audit, spend, retry, pick, team, earlier: earlierSession, copy, runCopy, throwaway, copyOnly, scopeHolds, working }: SessionStepDeps): RuntimeBindings['runtime'] {
  const step = async (req: Parameters<RuntimeBindings['runtime']>[0], viewing: { release?: () => Promise<void> }): ReturnType<RuntimeBindings['runtime']> => {
    // Every session slot taken (a 429 from the manager): wait for one to free, then fail with the reason.
    const slotted = async (start: () => SessionRecord | Promise<SessionRecord>): Promise<SessionRecord> => {
      const until = Date.now() + slotWaitMs;
      for (;;) {
        try { return await start(); } catch (e) {
          if ((e as { status?: number }).status !== 429 || req.signal.aborted) throw e;
          if (Date.now() >= until) throw new Error(`No session slot came free within ${Math.round(slotWaitMs / 1000)} seconds (ACC_WORKFLOW_SESSION_SLOT_WAIT_MS): ${(e as Error).message}`);
          await new Promise((r) => setTimeout(r, pollMs));
        }
      }
    };
    if (!req.projectId) throw new Error('This step runs in a project: set "Runs in project" in the workflow settings, or start the run from a project.');
    const project = projects.get(req.projectId);
    if (!project) throw new Error(`The project ${req.projectId} is not registered.`);
    const prompt = handoffPrompt(req, labelChars);
    for (const h of req.handoff ?? []) if (h.truncated) audit?.({ actor: 'app', area: 'workflows', action: 'hand-off cut', projectId: project.id, detail: `run ${req.runId}, step ${req.nodeId}: state.${h.key} cut at ${h.text.length} characters`, outcome: 'cut' });
    const open = (id: string) => personas.open(id, { projectId: project.id }).catch((e: unknown) => { throw new Error((e as { status?: number }).status === 404 ? `There is no persona "${id}".` : (e as Error).message); });
    const teamed = Boolean(req.asks?.length || req.dispatch);
    if (teamed && req.attended !== true) throw new Error(`This step ${req.dispatch ? 'hands work to other personas' : 'asks other personas'}, which needs you there for their approvals, so it does not run in a run nobody started by hand.`);
    if (teamed && !team) throw new Error('This host cannot start a step that works with other personas.');
    const persona = await open(req.personaId);
    const advisors = await Promise.all((req.asks ?? []).map(async (id) => ({ personaId: id, name: (await open(id)).session.name, role: 'advisor' as const, writes: [] })));
    const workers = await Promise.all((req.dispatch?.members ?? []).map(async (m) => ({ personaId: m.personaId, name: (await open(m.personaId)).session.name, role: 'worker' as const, writes: m.writes ?? [], ...(m.ownLimits ? { ownLimits: true } : {}) })));
    const writing = personaWrites(persona.session.denies) || workers.length > 0;
    // A lead's members make copies of their own from the project folder, so such an item gets none.
    const isolate = !!req.item && writing && !workers.length && (req.item.parallel || !!req.item.cardId) && !!copy;
    if (req.item?.parallel && writing && !isolate) {
      audit?.({ actor: 'app', area: 'workflows', action: 'parallel writing item refused', projectId: project.id, detail: `run ${req.runId}, step ${req.nodeId}, persona ${persona.session.id}, item ${req.item.index}`, outcome: 'refused' });
      throw new Error(PARALLEL_WRITE);
    }
    const own = req.attended === true ? spend.attended : spend.unattended;
    const budget = await spend.budget(req.runId, req.nodeId, own.budgetUsd ?? null);
    const within = (used: number) => {
      const left = budget.limitUsd - budget.spentUsd - used;
      if (left <= 0) throw new Error(`This run has used its budget of $${budget.limitUsd.toFixed(2)}, so the step was not started.`);
      return { ...own, budgetUsd: Math.min(own.budgetUsd ?? Infinity, left) };
    };
    let used = 0;
    const title = `${req.item?.label ? `${req.item.label}: ` : ''}Workflow step ${req.nodeId}`;
    const picked = pick ? await pick({ personaId: persona.session.id, profileId: persona.profileId, projectId: project.id, text: prompt, attended: req.attended === true }).catch(() => null) : null;
    const scope = req.item?.writes?.length ? req.item.writes : null;
    if (scope && !scopeHolds?.(picked?.profileId ?? persona.profileId)) throw new Error('This item may change only some files, and the agent of its persona edits files without asking ERZA, so that scope cannot be held. Choose a persona on an agent that asks.');
    const reader = !writing && !teamed;
    const discard = reader && !!copyOnly?.(picked?.profileId ?? persona.profileId, persona.session.denies);
    const owned = !!req.item && (req.item.parallel || !!req.item.cardId) && !!copy;
    const viewed = discard
      ? (!req.item && runCopy ? await runCopy({ runId: req.runId, project, discard: true }) : null) ?? (throwaway ? await throwaway({ runId: req.runId, project, item: !!req.item }) : null)
      : reader && !req.item && runCopy ? await runCopy({ runId: req.runId, project }) : null;
    viewing.release = viewed?.release;
    const shared = req.item && reader && owned && !discard ? await copy!({ runId: req.runId, project, item: req.item, name: title, existing: true }) : null;
    const place = req.item && isolate ? await copy!({ runId: req.runId, project, item: req.item, name: title }) : shared ?? (viewed && { cwd: viewed.cwd });
    const base = { persona: persona.session, ceiling: within(0), personaInstructions: persona.text, unattended: req.attended !== true, origin: 'workflow' as const, actor: 'app' as const, ...(req.approvalWaitMs ? { approvalWaitMs: req.approvalWaitMs } : {}), title, ...(place ? { cwd: place.cwd } : {}), ...(discard && viewed ? { throwaway: true } : {}), ...(scope ? { teamWrites: scope } : {}) };
    const more = { ...base, ...(place?.id ? { id: place.id } : {}), ...(picked ? { routing: picked.routing, ...(picked.effort ? { effort: { profile: picked.effort } } : {}) } : {}) };
    const tasks = workers.length && team ? Math.min(req.dispatch?.maxTasks ?? team.maxTasks, team.maxTasks) : 0;
    const lead: TeamSettings | null = teamed && team ? {
      maxParallel: workers.length ? Math.min(req.dispatch?.maxParallel ?? team.maxParallel, team.maxParallel) : 1, allowedProfiles: [],
      isolateChildren: workers.length > 0 && (req.dispatch?.isolate ?? team.git(project)), budget: tasks + (advisors.length ? team.asksPerStep : 0),
      allowDangerousChildren: false, members: [...workers, ...advisors], budgetUsd: base.ceiling.budgetUsd,
    } : null;
    const link = async (id: string) => { if (req.item?.cardId && working) await working(project.id, req.item.cardId, id, req.runId).catch((e: unknown) => { sessions.cancel(id, 'app', 'The card of this item could not be linked.'); throw e; }); };
    const received = (req.handoff ?? []).map(({ key, from, truncated }) => ({ key, from, truncated }));
    const capUsd = base.ceiling.budgetUsd === Infinity ? {} : { capUsd: base.ceiling.budgetUsd };
    const profileId = picked?.profileId ?? persona.profileId;
    const startFresh = async () => {
      const made = await slotted(() => (lead && team ? team.start(project, profileId, prompt, more, lead) : sessions.create(project, profileId, prompt, undefined, more)))
        .catch(async (e: unknown) => { await place?.release?.(); throw e; });
      await link(made.id);
      req.onHandle({ sessionId: made.id, profileId: persona.profileId, worktree: null, personaId: persona.session.id, exitReason: null, transcriptRef: made.id, received, resumed: false, ...capUsd });
      return made;
    };
    const fromNode = req.continueFrom && earlierSession && !teamed ? req.continueFrom : null;
    const picks = fromNode ? await continueEarlier({ sessions, earlier: earlierSession! }, {
      runId: req.runId, fromNode, projectId: project.id, personaId: persona.session.id, profileId, unattended: req.attended !== true,
      ...(place?.cwd ? { cwd: place.cwd } : {}), copyReused: !!place && !place.id, ceiling: within(0), slot: slotted,
      prompt: handoffPrompt({ ...req, handoff: (req.handoff ?? []).filter((h) => !h.from.includes(fromNode)) }, labelChars),
    }) : null;
    if (picks && 'why' in picks) audit?.({ actor: 'app', area: 'workflows', action: 'step started fresh instead of continuing', projectId: project.id, detail: `run ${req.runId}, step ${req.nodeId}: ${picks.why}`.slice(0, 500), outcome: 'fresh' });
    let before: { costUsd: number | null; tokens: Tokens } | null = picks && 'record' in picks ? picks.before : null;
    let record = picks && 'record' in picks ? picks.record : await startFresh();
    if (before) req.onHandle({ sessionId: record.id, profileId: persona.profileId, worktree: null, personaId: persona.session.id, exitReason: null, transcriptRef: record.id, received, resumed: true, ...capUsd });
    const stop = () => { sessions.cancel(record.id, 'app', 'The workflow step was cancelled.'); };
    if (req.signal.aborted) stop(); else req.signal.addEventListener('abort', stop, { once: true });
    let nudges = 0;
    const earlier: string[] = [];
    try {
      for (;;) {
        const now = sessions.get(record.id);
        if (!now) throw new Error('The session of this step is gone.');
        if (!isActiveSession(now.status)) {
          if (before && now.status !== 'completed' && !req.signal.aborted && !now.events.some((e) => e.turn === now.turn && (e.kind === 'text' || e.kind === 'tool'))) {
            audit?.({ actor: 'app', area: 'workflows', action: 'step started fresh instead of continuing', projectId: project.id, detail: `run ${req.runId}, step ${req.nodeId}: the continued turn did not start`, outcome: 'fresh' });
            before = null;
            record = await startFresh();
            continue;
          }
          const next = now.status === 'failed' && retry && !lead ? await retry(now) : null;
          if (next) {
            used += (costOf(now) ?? 0) - (before?.costUsd ?? 0);
            before = null;
            earlier.push(record.id);
            record = await slotted(() => sessions.create(project, next.profileId, prompt, undefined, { ...base, ceiling: within(used), routing: next.routing, ...(next.effort ? { effort: { profile: next.effort } } : {}) }));
            await link(record.id);
            req.onHandle({ sessionId: record.id, profileId: next.profileId, worktree: null, personaId: persona.session.id, exitReason: null, transcriptRef: record.id, received, resumed: false, earlier: [...earlier], ...capUsd });
            continue;
          }
          if (now.status !== 'completed') {
            const failed = (now.events.findLast((e) => e.kind === 'error') ?? (now.status === 'limited' ? now.events.findLast((e) => e.kind === 'status' && !!e.message) : undefined)) as { message: string } | undefined;
            const said = now.events.findLast((e) => e.kind === 'result' && !e.ok && !!e.text) as { text: string } | undefined;
            const why = failed?.message ?? said?.text;
            throw new Error(`The session ${now.status}${why ? `: ${why}` : '.'}`);
          }
          const text = now.events.filter((e) => e.turn === now.turn && e.kind === 'text').map((e) => (e as { text: string }).text).join('');
          const result = now.events.findLast((e) => e.kind === 'result' && e.turn === now.turn) as { ok: boolean; text?: string } | undefined;
          if (result && !result.ok) throw new Error(`The session ended without success${result.text ? `: ${result.text}` : '.'}`);
          if (!text.trim() && nudges < answerNudges && sessions.continue) { nudges += 1; sessions.continue(record.id, ANSWER_NUDGE); continue; }
          if (!text.trim()) throw new Error('The session ended without an answer.');
          const cost = costOf(now);
          const children = lead && team ? team.spent(record.id) : 0;
          const reading = tokensOf(now);
          const tokens = { inputTokens: reading.inputTokens - (before?.tokens.inputTokens ?? 0), outputTokens: reading.outputTokens - (before?.tokens.outputTokens ?? 0) };
          return { text, ...(sessionUse(now).tokens ? { tokens } : {}), costUsd: cost === null && !children ? (used || null) : (cost ?? 0) - (before?.costUsd ?? 0) + used + children };
        }
        await new Promise((r) => setTimeout(r, pollMs));
      }
    } finally { req.signal.removeEventListener('abort', stop); }
  };
  return async (req) => {
    const viewing: { release?: () => Promise<void> } = {};
    try { return await step(req, viewing); } finally { spend.release?.(req.runId, req.nodeId); await viewing.release?.(); }
  };
}
