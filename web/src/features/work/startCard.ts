import type { SessionResponse } from '../../../../contracts/api.ts';
import type { CardStartPlan, ReadyPlan } from '../../../../contracts/board.ts';
import { api, ApiError } from '../../shared/api.ts';
import type { AgentChoice } from './agentChoices.ts';
import { boardApi, cardPath } from './boardApi.ts';

export const startPlan = (projectId: string, id: string, anyway: boolean, override?: string, agent?: string) => api<CardStartPlan>(`${cardPath(projectId, id)}/start-plan`, { method: 'POST', body: { anyway, ...(override ? { override: { reason: override } } : {}), ...(agent ? { agent: { profileId: agent } } : {}) } });
export const readyPath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/board/start-ready`;
export const readyPlan = (projectId: string) => api<ReadyPlan>(readyPath(projectId));

export const isWaiting = (e: unknown): e is ApiError => e instanceof ApiError && (e.code === 'waiting' || e.code === 'kit-closed');
export const isLimited = (e: unknown): e is ApiError => e instanceof ApiError && (e.code === 'review-full' || e.code === 'spend-full');

// The project folder holds changes git does not have; the person says whether the card's copy takes them along.
export class UncommittedChoice extends Error {
  readonly plan: CardStartPlan;
  constructor(plan: CardStartPlan) { super(`${plan.uncommitted} changes in your project folder are not committed`); this.plan = plan; }
}
const noRepository = (e: unknown) => e instanceof ApiError && e.status === 409 && /not a git repository|no commit yet/.test(e.message);

// Starts one card's session in its own copy of the project on the card's branch; the server links the session to the card.
// include: undefined asks first when the project folder has uncommitted changes. A project that is not a git repository starts as it always did.
export async function startCard({ projectId, cardId, label, agent, fallback, anyway, isolate, include, planned, override }: {
  projectId: string; cardId: string; label: string; agent: AgentChoice; fallback?: AgentChoice | null; anyway: boolean; isolate: boolean; include?: boolean; planned?: CardStartPlan; override?: string;
}): Promise<string> {
  const auto = 'auto' in agent.body;
  const given = 'profileId' in agent.body ? agent.body.profileId : undefined;
  const plan = isolate ? planned ?? await startPlan(projectId, cardId, anyway, override, given) : null;
  const routed = auto ? (plan ?? (await startPlan(projectId, cardId, anyway, override).catch((e: unknown) => { if (noRepository(e)) return null; throw e; })))?.routing : plan?.routing;
  const unrouted = !routed || routed.mode === 'off' || routed.factors.some((f) => f.code === 'no-named-models' || f.code === 'routing-unavailable');
  const used = auto && unrouted && fallback ? fallback : agent;
  if (auto && !unrouted && !routed?.chosen) throw new Error(routed?.reason ?? 'Auto could not pick an agent for this card. Choose an agent yourself.');
  if (auto && !unrouted && routed?.needsPerson) throw new Error(`ERZA wants ${routed.tierLabel ?? 'a stronger tier'} for this card, which needs your click: choose an agent yourself, or pick ${routed.label}.`);
  if (!isolate && !auto && override) await startPlan(projectId, cardId, anyway, override).catch((e: unknown) => { if (!noRepository(e)) throw e; });
  if (plan && plan.uncommitted > 0 && include === undefined) throw new UncommittedChoice(plan);
  const { card, kit } = await boardApi.detail(projectId, cardId);
  const note = kit?.task?.instructions;
  const base = `${label}: ${card.title}${card.description ? `\n\n${card.description}` : ''}`;
  const into = plan?.prBase ? `\n\nWhen the work is done its pull request goes into ${plan.prBase}, not the main branch.` : '';
  const prompt = `${base}${note ? `\n\nOwner's instructions for this task:\n${note}` : ''}${into}`;
  const body = { projectId, cardId, ...(auto && !unrouted && routed?.chosen ? { profileId: routed.chosen.profileId, decisionId: routed.id, ...(routed.effort ? { profile: routed.effort } : {}) } : used.body), prompt };
  let r: SessionResponse;
  try { r = await api<SessionResponse>('/api/sessions', { method: 'POST', body: plan ? { ...body, isolate: true, branch: plan.branch, ...(plan.from ? { from: plan.from } : {}), ...(include ? { includeUncommitted: true } : {}) } : body }); }
  catch (e) { if (!plan || !noRepository(e)) throw e; r = await api<SessionResponse>('/api/sessions', { method: 'POST', body }); }
  return r.session.id;
}
