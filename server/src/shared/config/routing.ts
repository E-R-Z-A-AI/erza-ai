import path from 'node:path';
import { PAYERS, ROUTING_MODES, WORK_SOURCES, type Payer, type RoutingMode, type WorkSource } from '../../../../contracts/api.ts';
import { choice, flag, fraction, int, list, note, type ConfigContext } from './parse.ts';

export const ROUTING_STRATEGIES = ['table', 'expected-cost'] as const;
export const ROUTING_ESCALATIONS = ['off', 'propose', 'auto'] as const;

export interface RoutingConfig {
  routingMode: RoutingMode;
  routingEntryPoints: WorkSource[];
  routingStrategy: (typeof ROUTING_STRATEGIES)[number];
  routingPolicyFile: string;
  routingPolicyUserFile: string;
  routingAskAboveTier: string;
  routingEscalation: (typeof ROUTING_ESCALATIONS)[number];
  routingEscalationsMax: number;
  routingSizeUsd: number[];
  routingSizeFiles: number[];
  routingSizeChars: number[];
  routingHistoryMin: number;
  routingEstimateMin: number;
  routingStatsDays: number;
  routingProposalMargin: number;
  routingPersonUsdPerHour: number;
  routingDecidePerMinute: number;
  routingProposalCheckMs: number;
  routingDecisions: boolean;
  routingDecisionsThreshold: number;
  routingDecisionsOverrideThreshold: number;
  routingDecisionsCriticalThreshold: number;
  routingDecisionsTimeoutMs: number;
  routingLegacyTokens: { in: number; out: number };
  routingRangeLow: number;
  routingRangeHigh: number;
  routingPayerOrder: Payer[];
  routingMyRulesMax: number;
  routingRuleTextChars: number;
  routingInstructionsMaxChars: number;
  routingCompileTimeoutMs: number;
}

function sources(raw: string | undefined): WorkSource[] {
  const values = list(raw);
  if (!values.length) return [...WORK_SOURCES];
  const unknown = values.filter((v) => !(WORK_SOURCES as readonly string[]).includes(v));
  if (unknown.length) throw new Error(`ACC_ROUTING_ENTRY_POINTS must list entry points from ${WORK_SOURCES.join(', ')}, got '${unknown.join(', ')}'`);
  return values as WorkSource[];
}

function payers(env: NodeJS.ProcessEnv): Payer[] {
  note('ACC_ROUTING_PAYER_ORDER', 'text', 'plan,api');
  const values = list(env.ACC_ROUTING_PAYER_ORDER ?? 'plan,api');
  const unknown = values.filter((v) => !(PAYERS as readonly string[]).includes(v));
  if (unknown.length) throw new Error(`ACC_ROUTING_PAYER_ORDER must list payers from ${PAYERS.join(', ')}, got '${unknown.join(', ')}'`);
  return values as Payer[];
}

function bounds(env: NodeJS.ProcessEnv, name: string, fallback: string): number[] {
  note(name, 'text', fallback);
  const values = list(env[name] ?? fallback).map(Number);
  if (values.length !== 3 || values.some((v) => !Number.isFinite(v) || v <= 0) || values.some((v, i) => i > 0 && v <= values[i - 1])) throw new Error(`${name} must be three rising positive numbers, got '${env[name]}'`);
  return values;
}

export function routingConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): RoutingConfig {
  const mode = choice(env, 'ACC_ROUTING_MODE', ROUTING_MODES, 'on');
  note('ACC_ROUTING_ENTRY_POINTS', 'text', WORK_SOURCES.join(','));
  return {
    routingMode: mode,
    routingEntryPoints: sources(env.ACC_ROUTING_ENTRY_POINTS),
    routingStrategy: choice(env, 'ACC_ROUTING_STRATEGY', ROUTING_STRATEGIES, 'table'),
    routingPolicyFile: env.ACC_ROUTING_POLICY_FILE ?? path.resolve(import.meta.dirname, '../../features/routing/policy/defaults.json'),
    routingPolicyUserFile: env.ACC_ROUTING_POLICY_USER_FILE ?? path.join(dataDir, 'routing-policy.json'),
    routingAskAboveTier: env.ACC_ROUTING_ASK_ABOVE_TIER ?? 'strong',
    routingEscalation: choice(env, 'ACC_ROUTING_ESCALATION', ROUTING_ESCALATIONS, 'propose'),
    routingEscalationsMax: int(env, 'ACC_ROUTING_ESCALATIONS_MAX', 1),
    routingSizeUsd: bounds(env, 'ACC_ROUTING_SIZE_USD', '0.5,3,10'),
    routingSizeFiles: bounds(env, 'ACC_ROUTING_SIZE_FILES', '1,5,15'),
    routingSizeChars: bounds(env, 'ACC_ROUTING_SIZE_CHARS', '400,2000,8000'),
    routingHistoryMin: int(env, 'ACC_ROUTING_HISTORY_MIN', 20),
    routingEstimateMin: int(env, 'ACC_ROUTING_ESTIMATE_MIN', 5),
    routingStatsDays: int(env, 'ACC_ROUTING_STATS_DAYS', 60),
    // shortcut: placeholder, not yet measured; set it from the report once the log holds rows per cell.
    routingProposalMargin: fraction(env, 'ACC_ROUTING_PROPOSAL_MARGIN', 0.1),
    routingPersonUsdPerHour: fraction(env, 'ACC_ROUTING_PERSON_USD_PER_HOUR', 50),
    routingDecidePerMinute: int(env, 'ACC_ROUTING_DECIDE_PER_MINUTE', 120),
    routingDecisions: flag(env, 'ACC_ROUTING_DECISIONS', false),
    // shortcut: placeholders until calibrated from the report; a threshold only moves from its reliability table.
    routingDecisionsThreshold: fraction(env, 'ACC_ROUTING_DECISIONS_THRESHOLD', 0.7),
    routingDecisionsOverrideThreshold: fraction(env, 'ACC_ROUTING_DECISIONS_OVERRIDE_THRESHOLD', 0.9),
    routingDecisionsCriticalThreshold: fraction(env, 'ACC_ROUTING_DECISIONS_CRITICAL_THRESHOLD', 0.3),
    routingDecisionsTimeoutMs: int(env, 'ACC_ROUTING_DECISIONS_TIMEOUT_MS', 1_500),
    routingProposalCheckMs: int(env, 'ACC_ROUTING_PROPOSAL_CHECK_MS', 600_000),
    routingLegacyTokens: { in: int(env, 'ACC_ROUTING_LEGACY_INPUT_TOKENS', 60_000), out: int(env, 'ACC_ROUTING_LEGACY_OUTPUT_TOKENS', 3_000) },
    routingRangeLow: fraction(env, 'ACC_ROUTING_RANGE_LOW', 0.5),
    routingRangeHigh: fraction(env, 'ACC_ROUTING_RANGE_HIGH', 2),
    routingPayerOrder: payers(env),
    routingMyRulesMax: int(env, 'ACC_ROUTING_MY_RULES_MAX', 50),
    routingRuleTextChars: int(env, 'ACC_ROUTING_RULE_TEXT_CHARS', 200),
    routingInstructionsMaxChars: int(env, 'ACC_ROUTING_INSTRUCTIONS_MAX_CHARS', 2000),
    routingCompileTimeoutMs: int(env, 'ACC_ROUTING_COMPILE_TIMEOUT_MS', 60_000),
  };
}
