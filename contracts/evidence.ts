import type { Status, VerificationRun } from './report.ts';

export type EvidenceVerdict = 'pass' | 'warn' | 'block';
export interface EvidenceCheck { id: string; verdict: EvidenceVerdict; reason: string }
export interface EvidenceFile { path: string; bytes: number; state: 'modified' | 'untracked' | 'unchanged' | 'unknown'; added: number | null; removed: number | null }
export interface EvidenceCommand { command: string; state: 'done' | 'failed' | 'running' }
// diffSource: where the line counts come from; 'restore-point' compares with the restore point taken when the session started.
// at: when a person approved the output; null while it is unapproved. Only present for work with nothing to check automatically.
export interface EvidenceApproval { at: string | null }
export interface EvidenceResponse {
  sessionId: string; repository: boolean; diffSource: 'git' | 'restore-point' | null;
  files: EvidenceFile[]; totals: { added: number; removed: number };
  commands: EvidenceCommand[]; commandsOmitted: number;
  checks: EvidenceCheck[];
  harness: { status: Status; run: VerificationRun | null } | null;
  // Whether a check ran after the last change to code; null when the session changed no code.
  afterChange: AfterChange | null;
  approval: EvidenceApproval | null;
}
// source: 'kit' is a check the kit recorded with its exit code; 'session' is one the session ran, whose exit code is not reported.
export interface AfterChange { ran: 'yes' | 'no' | 'unknown'; source: 'kit' | 'session' | null; command: string | null; exit: number | null; passed: boolean | null; at: string | null }
// What an approved call can reach, assigned by the host from the tool alone; ascending, so an unknown tool takes the last.
export const RISK_TIERS = ['read', 'write', 'shell', 'network', 'external'] as const;
export type RiskTier = (typeof RISK_TIERS)[number];
export const APPROVAL_RULES = ['ask', 'allow-logged'] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];
export type ApprovalPolicy = Partial<Record<RiskTier, ApprovalRule>>;
// A command a project allows without asking: exact words, or a fixed start then anything (pattern ends in " …" or "*").
export interface CommandRule { id: string; pattern: string; addedAt: string; uses: number; lastUsedAt?: string }
// times: how often the person allowed this exact command here; sessions: in how many conversations.
export interface CommandSuggestion { pattern: string; times: number; sessions: number }
export interface CommandRulesResponse { rules: CommandRule[]; suggestions: CommandSuggestion[] }

export const AUDIT_AREAS = ['approvals', 'sessions', 'mcp', 'harness', 'projects', 'memory', 'skills', 'schedules', 'packs', 'isolation', 'models', 'assistant', 'audit', 'remote', 'team', 'plan', 'agents', 'providers', 'lifecycle', 'restore', 'settings', 'artifacts', 'personal', 'executor', 'access', 'workflows', 'connections', 'board', 'agile', 'browser', 'setup'] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];
export type AuditActor = 'person' | 'agent' | 'app';
// hash: sha256 over the row's other fields, prevHash included, so changing or dropping any row breaks every later one.
export interface AuditRow { seq: number; at: string; actor: AuditActor; area: AuditArea; action: string; projectId?: string; sessionId?: string; detail: string; outcome: string; prevHash: string; hash: string }
// anchored: 'genesis' when the kept rows start the chain; 'rotated' when older rows were rolled away and the first kept row is trusted as the start.
export interface AuditChain { ok: boolean; rows: number; firstBrokenSeq: number | null; problem: string | null; anchored: 'genesis' | 'rotated' | 'empty' }
export interface AuditResponse { rows: AuditRow[]; chain: AuditChain }
