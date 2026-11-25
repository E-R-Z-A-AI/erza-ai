import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { AssistantAnswer, AssistantConfirmResponse, AssistantTurn, AssistantOutcome, AssistantProjectChoice, AssistantRouteResponse, ViewId, PersonalAnswer } from '../../../../contracts/api.ts';
import type { Citation } from '../../../../contracts/workflow-chat.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody, sentFrom } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { failureOf, type ChatService, type DecisionService } from '../models/index.ts';
import { answer, chooseProject, clarify, turnsFrom, type ChatPlace, type Grounding, modelDown, PORTFOLIO } from './answer.ts';
import { Catalog, type CatalogInput, type Target } from './catalog.ts';
import { route as routeRequest } from './router.ts';
import { resolveProject, type ResolveProject, type Resolution } from './resolve.ts';
import { Proposals, type StoredProposal } from './proposals.ts';
import { riskFlags } from '../routing/index.ts';

export interface AssistantDeps {
  config: Config;
  chat: () => ChatService | null;
  // Where the Chat model runs, for the words used when it fails.
  chatPlace?: () => ChatPlace;
  // Resolves once a load of the Chat model in flight is done, or after maxMs.
  chatWarm?: (maxMs: number) => Promise<void>;
  decisions?: () => DecisionService | null;
  catalog: (projectId: string | null) => CatalogInput;
  // A null project is a question about all of them: the grounding then comes from a search across every project.
  grounding: (projectId: string | null, text: string) => Promise<Grounding>;
  resolvable: () => Promise<ResolveProject[]>;
  // The project of every hit of a search across all projects.
  hitProjects: (text: string) => Promise<string[]>;
  // The ordinary session start: the runtime's default mode, with someone there to approve.
  // profileId: an agent profile the person picked on confirming; absent, the configured one.
  startSession: (projectId: string, prompt: string, profileId?: string) => Promise<string>;
  // Where work with no project named and none open runs; made on first use, so asked only when such a session is chosen.
  personalSpace?: () => { id: string; name: string } | null;
  audit?: Audit;
  // True when the person already started this same request by hand within the last ms, so a proposal left unanswered does not start it again.
  startedByHand?: (projectId: string, prompt: string, ms: number) => boolean;
  // ERZA's own answering path for a question its rules can answer without the action router; null hands over.
  personal?: (text: string) => Promise<PersonalAnswer | null>;
  // A message to a live workflow that starts on chat; null when there is no such workflow.
  workflow?: (workflowId: string, text: string, conversationId?: string, projectId?: string | null, here?: boolean) => Promise<{ runId: string; status: string; reply: string | null; failure: string | null; awaiting?: boolean; citations?: Citation[]; started?: true } | null>;
}

const workflowText = (r: { status: string; reply: string | null; failure: string | null; awaiting?: boolean; started?: true }) => {
  if (r.started) return r.reply ?? 'The workflow started.';
  if (r.awaiting) return r.reply ?? 'The workflow is waiting for your next message.';
  if (r.status === 'failed') return `The workflow failed: ${r.failure ?? 'no reason was given'}.`;
  if (r.status === 'cancelled') return 'The workflow was cancelled.';
  if (r.status === 'waiting') return 'The workflow is paused for your approval. Open the Inbox to answer it.';
  if (r.status !== 'finished') return 'The workflow is still running. Follow it on the Workflows screen.';
  return r.reply ?? 'The workflow finished without a reply.';
};

const label = (route: StoredProposal['route'], target: Target, text: string) => {
  if (route === 'session') return `Start a session in ${target.name}: ${text.replace(/\s+/g, ' ').slice(0, 120)}`;
  if (route === 'skill') return `Open the skill ${target.name}`;
  if (route === 'schedule') return `Open the schedule ${target.name}`;
  return target.kind === 'project' ? `Open the project ${target.name}` : `Open ${target.name}`;
};

function outcomeOf(p: StoredProposal, sessionId: string | null): AssistantOutcome {
  if (p.route === 'session') return { kind: 'session', projectId: p.target, sessionId: sessionId! };
  if (p.route === 'skill') return { kind: 'open', view: 'skills', projectId: p.projectId, focus: p.target };
  if (p.route === 'schedule') return { kind: 'open', view: 'schedules', projectId: p.projectId, focus: p.target };
  return p.kind === 'project' ? { kind: 'open', view: 'overview', projectId: p.target, focus: null } : { kind: 'open', view: p.target as ViewId, projectId: p.projectId, focus: null };
}

const CLOUD: ChatPlace = { local: false, ollama: false, server: null };

export function assistantRoutes({ config, chat, chatPlace = () => CLOUD, chatWarm = async () => {}, decisions = () => null, catalog, grounding, resolvable, hitProjects, startSession, startedByHand = () => false, audit = () => {}, personal, workflow, personalSpace = () => null }: AssistantDeps): Hono {
  const app = new Hono();
  const proposals = new Proposals(config.assistantProposalTtlMs, config.assistantProposalLimit);
  // The utterance itself is never logged, only a hash that tells repeats apart.
  const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
  // What a proposal that started by itself became, so a late confirm opens it instead of failing.
  const started = new Map<string, AssistantOutcome>();
  const startUnanswered = async (id: string) => {
    let p: StoredProposal;
    try { p = proposals.take(id); } catch { return; }
    const row = (outcome: string, extra: { sessionId?: string; detail?: string } = {}) => audit({
      actor: 'app', area: 'assistant', action: 'proposal started without an answer', ...(p.projectId ? { projectId: p.projectId } : {}), ...(extra.sessionId ? { sessionId: extra.sessionId } : {}),
      detail: `${p.hash} · ${p.modelId} · waited ${Math.round(config.autoConfirmWaitMs / 1000)} s${extra.detail ? `: ${extra.detail}` : ''}`, outcome,
    });
    // The person's own start lands near the beginning of the wait, so the look-back is the whole dedupe window, not the wait.
    if (startedByHand(p.target, p.prompt, Math.max(config.autoConfirmWaitMs, config.sessionDedupeMs))) { row('skipped', { detail: 'the same request was already started by hand' }); return; }
    try {
      const sessionId = await startSession(p.target, p.prompt);
      while (started.size >= config.assistantProposalLimit) started.delete(started.keys().next().value!);
      started.set(id, outcomeOf(p, sessionId));
      row('started', { sessionId });
    } catch (error) { row('failed', { detail: (error as Error).message }); }
  };

  app.post('/api/assistant/route', async (c) => {
    const b = await readBody(c);
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) throw new HttpError('Say or type what you want.');
    if (text.length > config.assistantTextChars) throw new HttpError(`Keep it under ${config.assistantTextChars} characters; for longer work start a session.`);
    if (b.workflowId !== undefined) {
      if (typeof b.workflowId !== 'string' || !b.workflowId) throw new HttpError('workflowId: a workflow that starts on chat.');
      if (b.conversationId !== undefined && (typeof b.conversationId !== 'string' || !b.conversationId)) throw new HttpError('conversationId: the conversation to continue.');
      const sent = workflow ? await workflow(b.workflowId, text, b.conversationId as string | undefined, sentFrom(b.projectId), byPersonHere(c, config)) : null;
      if (!sent) throw new HttpError('That workflow is not live or does not start on chat.', 404);
      audit({ actor: 'person', area: 'assistant', action: 'request sent to a workflow', detail: `${hashOf(text)} · ${b.workflowId} · ${sent.status}`, outcome: sent.status });
      return c.json({ decision: { route: 'answer', confidence: 1, reason: 'You chose to send this to a workflow.' }, answer: { text: workflowText(sent), sources: [...new Set((sent.citations ?? []).map((c) => c.path))] }, workflow: { runId: sent.runId, status: sent.status, inbox: sent.status === 'waiting' && !sent.awaiting, ...(sent.awaiting ? { awaiting: true } : {}), ...(sent.citations?.length ? { citations: sent.citations } : {}) } } satisfies AssistantRouteResponse);
    }
    const projectId = typeof b.projectId === 'string' && b.projectId ? b.projectId : null;
    const earlier = turnsFrom(b.history, config.assistantHistoryTurns, config.assistantTextChars);
    const own = personal ? await personal(text) : null;
    if (own) return c.json({ decision: { route: 'answer', confidence: 1, reason: `ERZA answered from its own records (${own.route}).` }, answer: { text: own.text, sources: [], personal: own } } satisfies AssistantRouteResponse);
    if (!chat()) throw new HttpError('The quick assistant needs a Chat model. Set one up on the Models screen.', 409);
    await chatWarm(config.assistantWarmWaitMs);
    const service = chat();
    if (!service) throw new HttpError('The quick assistant needs a Chat model. Set one up on the Models screen.', 409);
    // A subscription starts its program for every reply, so it is given longer to decide.
    const routeTimeoutMs = service.id.startsWith('subscription:') ? config.assistantSubscriptionTimeoutMs : config.assistantTimeoutMs;
    const input = catalog(projectId);
    if (projectId && !input.projects.some((p) => p.id === projectId)) throw new HttpError('Choose a registered project.', 404);
    const targets = new Catalog(input, config.assistantTargetLimit);
    const currentKey = projectId ? targets.keyOf('project', projectId) : null;
    const current = currentKey ? targets.targets.get(currentKey) ?? null : null;
    const typed = { threshold: config.decisionsThreshold, timeoutMs: config.decisionsTimeoutMs, maxCandidates: config.decisionsMaxCandidates };
    const home = (): Target | null => {
      if (current) return current;
      try { const p = personalSpace(); return p ? { kind: 'project', id: p.id, name: p.name } : null; } catch { return null; }
    };
    const decided = await routeRequest({ chat: service, decisions: decisions() }, text, targets, current, { threshold: config.assistantThreshold, timeoutMs: routeTimeoutMs, maxTokens: config.assistantRouteMaxTokens, typed }, home);
    const { decision, target, fallback } = decided;
    const hash = hashOf(text);
    const shadow = config.assistantShadow;
    audit({
      actor: 'person', area: 'assistant', action: 'request routed', ...(projectId ? { projectId } : {}),
      detail: `${hash} · ${decision.decidedBy === 'decisions' ? 'decisions model' : service.id}${decision.typedSkipped ? ` (typed ${decision.typedSkipped})` : ''} · ${decided.guess?.route ?? decision.route}${target ? ` → ${target.kind}` : ''} at ${decision.confidence.toFixed(2)}${fallback ? `, ${fallback}${decided.failure ? ` (${decided.failure})` : ''}` : ''} · ${decided.ms} ms`,
      outcome: shadow ? 'shadow' : decision.route,
    });

    const limits = { clearRatio: config.assistantProjectClearRatio, minScore: config.assistantProjectMinScore, cardWeight: config.assistantProjectCardWeight, hitWeight: config.assistantProjectHitWeight };
    const which = async (): Promise<Resolution> => {
      const all = await resolvable();
      const first = resolveProject({ text, projects: all, currentProjectId: projectId, hitProjectIds: [], limits });
      if (first.kind === 'named' || first.kind === 'current') return first;
      return resolveProject({ text, projects: all, currentProjectId: projectId, hitProjectIds: await hitProjects(text).catch(() => []), limits });
    };
    interface Settled { answer?: AssistantAnswer; project?: { id: string; name: string }; choice?: AssistantProjectChoice }
    const answerNow = async (): Promise<Settled> => {
      const found = await which();
      if (found.kind === 'ask') return { choice: { question: chooseProject(text, found.candidates.map((p) => p.name)), candidates: found.candidates.map((p) => ({ id: p.id, name: p.name })) } };
      const project = 'project' in found ? { id: found.project.id, name: found.project.name } : undefined;
      try {
        const given = await answer(service, text, await grounding(project?.id ?? null, text), { timeoutMs: config.assistantAnswerTimeoutMs, maxTokens: config.assistantAnswerMaxTokens, labelChars: config.untrustedLabelChars }, earlier);
        // A project the person named or has open is always named; one only inferred, when the answer drew on what ERZA holds about it.
        const named = found.kind === 'named' || found.kind === 'current' || given.sources.some((s) => s !== PORTFOLIO);
        return project && named ? { answer: { ...given, text: `${project.name}: ${given.text}` }, project } : { answer: given };
      } catch (error) { return { answer: modelDown(text, service.id, failureOf(error), chatPlace()) }; }
    };
    if (shadow) return c.json({ decision, ...(await answerNow()), shadow: true } satisfies AssistantRouteResponse);
    if (fallback === 'unavailable') return c.json({ decision, answer: modelDown(text, service.id, decided.failure, chatPlace()) } satisfies AssistantRouteResponse);
    if (fallback) return c.json({ decision, answer: clarify(text, decided.guess) } satisfies AssistantRouteResponse);
    if (decision.route === 'answer' || !target) return c.json({ decision, ...(await answerNow()) } satisfies AssistantRouteResponse);

    const route = decision.route;
    const risk = route === 'session' ? riskFlags(text, config.riskWords) : [];
    // An unflagged session proposal nobody answers starts by itself; one shorter-lived than the wait, or asked with manualStart, never does.
    const wait = b.manualStart !== true && route === 'session' && !risk.length && config.autoConfirmWaitMs > 0 && config.autoConfirmWaitMs < config.assistantProposalTtlMs ? config.autoConfirmWaitMs : 0;
    const stored = proposals.add({ route, target: target.id, kind: target.kind, label: label(route, target, text), projectId, prompt: text, hash, modelId: service.id, risk, startsAt: wait ? new Date(Date.now() + wait).toISOString() : null });
    if (wait) setTimeout(() => void startUnanswered(stored.id), wait).unref();
    const { prompt: _p, hash: _h, modelId: _m, kind: _k, ...proposal } = stored;
    return c.json({ decision, proposalId: stored.id, proposal } satisfies AssistantRouteResponse);
  });

  app.post('/api/assistant/proposals/:id/confirm', async (c) => {
    const already = started.get(c.req.param('id'));
    if (already) return c.json({ outcome: already } satisfies AssistantConfirmResponse);
    const p = proposals.take(c.req.param('id'));
    const note = (outcome: string, extra: { sessionId?: string; detail?: string } = {}) => audit({
      actor: 'person', area: 'assistant', action: 'proposal confirmed', ...(p.projectId ? { projectId: p.projectId } : {}), ...(extra.sessionId ? { sessionId: extra.sessionId } : {}),
      detail: `${p.hash} · ${p.modelId} · ${p.route} → ${p.kind}${extra.detail ? `: ${extra.detail}` : ''}`, outcome,
    });
    const { profileId } = await readBody(c);
    if (profileId !== undefined && typeof profileId !== 'string') throw new HttpError('profileId must be an agent profile id.');
    let sessionId: string | null = null;
    if (p.route === 'session') {
      try { sessionId = await startSession(p.target, p.prompt, profileId); } catch (error) { note('failed', { detail: (error as Error).message }); throw error; }
    }
    note('confirmed', sessionId ? { sessionId } : {});
    return c.json({ outcome: outcomeOf(p, sessionId) } satisfies AssistantConfirmResponse);
  });

  app.post('/api/assistant/proposals/:id/reject', (c) => {
    const p = proposals.take(c.req.param('id'));
    audit({ actor: 'person', area: 'assistant', action: 'proposal rejected', ...(p.projectId ? { projectId: p.projectId } : {}), detail: `${p.hash} · ${p.modelId} · ${p.route} → ${p.kind}`, outcome: 'rejected' });
    return c.json({ ok: true });
  });

  return app;
}
