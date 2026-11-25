import type { PersonalAnswer } from './personal.ts';
import type { Citation } from './workflow-chat.ts';
import type { RiskFlag } from './auto.ts';
import type { ViewId } from './guide.ts';

// The quick assistant only decides; anything but an answer waits as a proposal the person confirms.
export const ASSISTANT_ROUTES = ['answer', 'session', 'skill', 'schedule', 'open'] as const;
export type AssistantRoute = (typeof ASSISTANT_ROUTES)[number];
// decidedBy: which model chose the route; typedSkipped: why the Decisions model did not, when one was set up.
export type AssistantDecidedBy = 'decisions' | 'chat';
export const TYPED_SKIPS = ['failed', 'low-confidence', 'no-target'] as const;
export type TypedSkip = (typeof TYPED_SKIPS)[number];
export interface AssistantDecision { route: AssistantRoute; target?: string; confidence: number; reason: string; decidedBy?: AssistantDecidedBy; typedSkipped?: TypedSkip }
// personal: set when ERZA's own records answered it (status, cross-project, recall), the same path as the Personal screen.
export interface AssistantAnswer { text: string; sources: string[]; personal?: PersonalAnswer }
// One earlier exchange of the same conversation, sent back so a follow-up ("and the other one?") is understood.
export interface AssistantTurn { asked: string; answered: string }
// shadow: the decision was only logged; nothing is proposed and the answer path runs instead.
// startsAt: when an unflagged session proposal starts by itself unless answered; null when it waits for the person.
export interface AssistantProposal { id: string; route: Exclude<AssistantRoute, 'answer'>; target: string; label: string; projectId: string | null; expiresAt: string; risk: RiskFlag[]; startsAt: string | null }
// Two projects fit the request about equally: the person is asked which one.
export interface AssistantProjectChoice { question: string; candidates: { id: string; name: string }[] }
// project: the project the answer is about, also named at the start of the answer.
// workflow: the answer came from a workflow the person chose; inbox: it is waiting on them there.
// awaiting: the workflow asked a question and waits for the next message; send it with this runId as the conversation.
export interface AssistantWorkflowRun { runId: string; status: string; inbox: boolean; awaiting?: boolean; citations?: Citation[] }
export interface AssistantRouteResponse { workflow?: AssistantWorkflowRun; decision: AssistantDecision; proposalId?: string; proposal?: AssistantProposal; answer?: AssistantAnswer; shadow?: boolean; project?: { id: string; name: string }; choice?: AssistantProjectChoice }
// What the web does after a confirm: a session was started, or a screen should open (skill and schedule open their screen).
export type AssistantOutcome = { kind: 'session'; projectId: string; sessionId: string } | { kind: 'open'; view: ViewId; projectId: string | null; focus: string | null };
export interface AssistantConfirmResponse { outcome: AssistantOutcome }
