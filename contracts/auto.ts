import type { ErzaEffort } from './models.ts';
import type { RoutingDecision } from './routing.ts';
import type { SessionStage } from './sessions.ts';

// What Auto reads from the request before a turn starts; unknown when no rule matched.
export const TASK_KINDS = ['question', 'summary', 'write', 'review', 'plan', 'research', 'change', 'unknown'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export interface AutoSkip { agentId: string; label: string; reason: string }
// agentId null: nothing Auto may pick is available, and the person has to choose.
// Words that make a request risky; a flagged request never starts without the person.
export const RISK_FLAGS = ['deletion', 'money', 'secrets', 'production', 'sends-out'] as const;
export type RiskFlagKind = (typeof RISK_FLAGS)[number];
export interface RiskFlag { flag: RiskFlagKind; word: string }
// Where to start, each with its reason: a skill of the project, a knowledge source, or a file from the project card.
export interface PointerItem { type: 'skill' | 'knowledge' | 'file'; name: string; reason: string }
// suggested: connection ids of the project's enabled MCP servers worth offering for this request; the person can change them.
export interface McpSuggestion { suggested: string[]; reason: string }
export interface EffortSuggestion { profile: string; effort: ErzaEffort; reason: string }
export interface AutoDecision { agentId: string | null; label: string | null; kind: TaskKind; reason: string; skipped: AutoSkip[]; risk?: RiskFlag[]; domain?: { id: string; why: string }; pointer?: PointerItem[]; mcp?: McpSuggestion; effort?: EffortSuggestion; plan?: PlanSuggestion; routing?: RoutingDecision }
export interface PlanSuggestion { reason: string }
export interface PlanStep { title: string; files: string[]; check: string }
export interface PlanSpec { goal: string; steps: PlanStep[]; checks: string[] }
export const PLAN_STATES = ['planning', 'refused', 'awaiting-approval', 'running', 'done', 'failed', 'rejected', 'cancelled', 'interrupted'] as const;
export type PlanState = (typeof PLAN_STATES)[number];
// tries: sessions started for the step. evidence: why the last try failed, for the person's re-plan.
export interface PlanStepRun { status: 'pending' | 'running' | 'done' | 'failed'; sessionIds: string[]; tries: number; evidence: string | null }
// id is the planner session's id. reason: why a refused plan was refused, or why a run stopped. interrupted: a restart cut it; never resumed.
export interface PlanRun { id: string; projectId: string; prompt: string; state: PlanState; reason: string | null; spec: PlanSpec | null; steps: PlanStepRun[]; createdAt: string; updatedAt: string }
export interface PlanResponse { plan: PlanRun | null }
export interface AutoRequest { projectId: string; prompt: string; stage?: SessionStage | null }
export interface AutoResponse { decision: AutoDecision }
// Kept on a session Auto was shown for: what it picked and why, and whether the person started another agent instead.
export interface AutoStamp { agentId: string | null; kind: TaskKind; reason: string; chosen: string; overridden: boolean }
