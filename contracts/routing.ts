import type { RiskFlag, RiskFlagKind, TaskKind } from './auto.ts';
import type { SessionStage, SessionStatus } from './sessions.ts';

export const ROUTING_MODES = ['off', 'on'] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];
export const WORK_SOURCES = ['chat', 'card', 'plan-step', 'workflow-step', 'schedule', 'team-task', 'assistant', 'handoff'] as const;
export type WorkSource = (typeof WORK_SOURCES)[number];
export const WORK_SIZES = ['S', 'M', 'L', 'XL'] as const;
export type WorkSize = (typeof WORK_SIZES)[number];
export const ESCALATION_SIGNALS = ['failed', 'checker-unmet', 'gate-blocked', 'review-rejected', 'reopened', 'person-retry', 'unsure'] as const;
export type EscalationSignal = (typeof ESCALATION_SIGNALS)[number];
export const OUTCOME_SIGNALS = [...ESCALATION_SIGNALS, 'gate-ready', 'approved'] as const;
export type OutcomeSignal = (typeof OUTCOME_SIGNALS)[number];
export const FAILURE_KINDS = ['start', 'limit', 'budget', 'cancelled', 'work'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];
export const ROUTING_LEVELS = ['settings', 'projects', 'personas'] as const;
export type RoutingLevel = (typeof ROUTING_LEVELS)[number];

// Who is billed for a run: a plan already paid for, per use on an API key, this computer, or an ACP program's own account.
export const PAYERS = ['plan', 'api', 'local', 'program'] as const;
export type Payer = (typeof PAYERS)[number];

export interface Executor { profileId: string; runtime: string; model: string | null; tier: string | null; effortProfile: string | null; personaId: string | null; payer?: Payer }

export interface WorkAttempt { executor: Executor; outcome: SessionStatus; signal: EscalationSignal | null; costUsd: number | null }

export interface WorkRequest {
  source: WorkSource; projectId: string; attended: boolean;
  text: string;
  trusted: boolean;
  kind?: TaskKind; stage?: SessionStage | null;
  personaId?: string; mode?: string;
  pinned?: { by: 'person' | 'definition' | 'agent'; profileId?: string; model?: string; effortProfile?: string };
  within?: string[];
  writes?: string[]; doneGate?: boolean; budgetUsd?: number | null;
  estimate?: { usd: number | null; minutes: number | null; reviewRounds: number | null };
  needs?: ('mcp' | 'vision' | 'skill-allowlist')[];
  attempts?: WorkAttempt[];
  makerTier?: string;
  item?: { kind: 'card' | 'plan-step' | 'workflow-step' | 'schedule' | 'team-task'; id: string };
  legacy?: { profileId: string; model: string | null } | null;
  files?: number;
  domain?: string | null;
}

export interface TypedReading { model: string; ms: number; answers: Record<string, { value: string | number; p: number; used: boolean }>; skipped: 'failed' | 'timeout' | 'low-confidence' | null }
export interface RoutingFactor { code: string; text: string }
export interface RoutingSkip { profileId: string; label: string; code: string; reason: string }

export interface RoutingEstimate { usd: number | null; lowUsd: number | null; highUsd: number | null; legacyUsd: number | null; basis: 'history' | 'card-estimate' | 'policy-table' | 'unknown' }

export const NEEDS_PERSON = ['above-ask-tier', 'no-candidate', 'weaker-runtime', 'agent-pin-below-floor'] as const;
export type NeedsPerson = (typeof NEEDS_PERSON)[number];

export interface RoutingDecision {
  id: string; at: string; mode: RoutingMode; policy: string; source: WorkSource;
  read: { kind: TaskKind; kindWhy: string; domain: string | null; size: WorkSize; sizeWhy: string; critical: boolean; risk: RiskFlag[]; decidedBy: 'rules' | 'rules+decisions'; typed?: TypedReading };
  floor: string; target: string;
  chosen: Executor | null;
  picked: Executor | null;
  legacy: Executor | null;
  reason: string; factors: RoutingFactor[]; skipped: RoutingSkip[];
  estimate: RoutingEstimate;
  alternatives: { up: Executor | null; down: Executor | null };
  needsPerson: NeedsPerson | null;
  attempt: number; escalatedFrom?: string;
  pinned: boolean; belowFloor: boolean;
  label: string; tierLabel: string | null; effort: string | null;
  // A persona the person's own rule starts this work as; the person can use an agent instead.
  persona?: { id: string; rule: string };
}

export interface RoutingStamp {
  decisionId: string; mode: RoutingMode; source: WorkSource; policy: string;
  kind: TaskKind; size: WorkSize; critical: boolean; floor: string; tier: string | null;
  picked: string | null; pickedModel: string | null; chosen: string; chosenModel: string | null; overridden: boolean;
  legacy: string | null; legacyModel: string | null;
  reasonCodes: string[]; reason: string; estimateUsd: number | null; skippedCodes: string[]; decidedBy: 'rules' | 'rules+decisions';
  belowFloor: boolean; attempt: number; escalatedFrom?: string; item?: WorkRequest['item'];
}

export interface PolicyRule {
  id: string; text: string; on: boolean;
  when?: { kinds?: TaskKind[]; critical?: boolean; risk?: RiskFlagKind[] | true; doneGate?: boolean; attended?: boolean; domain?: string[]; group?: string[]; source?: WorkSource[] };
  minTier?: string | Record<string, string>;
  effort?: string;
}
// A rule the person wrote: when every condition given holds, then one action. It moves the pick only between the floor
// (the shipped hard rules included) and the ask tier; it never lowers a floor. text: the rule in words, named in Why.
export const MY_RULE_WHEN = ['kinds', 'domain', 'words', 'sizes'] as const;
export const MY_RULE_THEN = ['tier', 'agent', 'persona'] as const;
// from: 'instructions' when compiled from the person's own words and confirmed; a new compile replaces only those.
export interface MyRule {
  id: string; text: string; from?: 'instructions';
  when: { kinds?: TaskKind[]; domain?: string[]; words?: string[]; sizes?: WorkSize[] };
  then: { tier?: string; agent?: string; persona?: string };
}
export interface KindPolicy { floor: string; effort: string }
export interface RoutingPolicy {
  tiers: string[];
  kinds: Record<TaskKind, KindPolicy>;
  table: Record<TaskKind, Record<WorkSize, string>>;
  rules: PolicyRule[];
  prefer: Partial<Record<TaskKind, string[]>>;
  personaByKind: Partial<Record<TaskKind, string>>;
  criticalPaths: string[];
  typicalTokens: Partial<Record<TaskKind, Partial<Record<WorkSize, { in: number; out: number }>>>>;
  priors: Partial<Record<TaskKind, Partial<Record<WorkSize, Record<string, number>>>>>;
  reviewMinutes: Record<WorkSize, number>;
  myRules: MyRule[];
}

export interface PolicyPatch {
  mode?: RoutingMode;
  tiers?: string[];
  kinds?: Partial<Record<TaskKind, Partial<KindPolicy>>>;
  table?: Partial<Record<TaskKind, Partial<Record<WorkSize, string>>>>;
  rules?: (Partial<PolicyRule> & { id: string })[];
  prefer?: Partial<Record<TaskKind, string[]>>;
  personaByKind?: Partial<Record<TaskKind, string>>;
  criticalPaths?: string[];
  typicalTokens?: RoutingPolicy['typicalTokens'];
  priors?: RoutingPolicy['priors'];
  reviewMinutes?: Partial<Record<WorkSize, number>>;
  myRules?: MyRule[];
  // The person's own words on how to choose; read only when saved, never per request.
  instructions?: string;
  executors?: PersonaExecutors;
}
export interface PersonaExecutors { mode: 'fixed' | 'routed'; minTier?: string; allow?: string[] }
export interface RoutingPolicyFile { version: 1; settings: PolicyPatch; projects: Record<string, PolicyPatch>; personas: Record<string, PolicyPatch> }

export interface PolicyProblem { rule: string; message: string }
export interface RoutingPolicyResponse { policy: RoutingPolicy; hash: string; mode: RoutingMode; entryPoints: WorkSource[]; strategy: string; file: RoutingPolicyFile; warnings: PolicyProblem[]; problem: string | null }
export interface RoutingPolicySaveResponse extends RoutingPolicyResponse { loosened: string[] }

export interface RoutingExecutorView { profileId: string; label: string; runtime: string; model: string | null; tier: string | null; state: string; priceInPerM: number | null; priceOutPerM: number | null; local: boolean; eligible: Record<string, string | null> }
export interface RoutingExecutorsResponse { executors: RoutingExecutorView[] }
export interface RoutingDecideRequest { projectId: string; text: string; kind?: TaskKind; attended?: boolean; trusted?: boolean; source?: WorkSource }
export interface RoutingDecideResponse { decision: RoutingDecision }

export interface ReportCell { kind: TaskKind; size: WorkSize | null; tier: string | null; rows: number; enough: boolean; reworkRate: number | null; firstPassRate: number | null; failureRate: number | null }
export interface RoutingReport {
  days: number; projectId: string | null;
  starts: number; routed: number; changed: number; overridden: number; belowFloor: number;
  turns: number; workFailures: number; startFailures: number; workFailureRate: number | null;
  items: number; approved: number; firstPass: number; reworked: number; firstPassRate: number | null; reworkRate: number | null;
  costUsd: number | null; costPerAccepted: number | null; reviewMinutes: number; personUsdPerHour: number;
  escalated: number; escalationRate: number | null;
  legacyUsd: number | null; savingAtMostUsd: number | null; coverage: { priced: number; total: number };
  estimateAccuracy: number | null;
  cells: ReportCell[];
  note: string;
}

export interface RoutingCompileRequest { text: string; projectId?: string }
export interface RoutingCompileResponse { rules: MyRule[]; dropped: string[]; model: string }

export interface RoutingProposal { id: string; direction: 'raise' | 'lower'; kind: TaskKind; size: WorkSize; from: string; to: string; text: string }
export interface RoutingProposalsResponse { proposals: RoutingProposal[] }
