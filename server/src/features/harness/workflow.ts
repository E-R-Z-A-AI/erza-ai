import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { HarnessDetection, HarnessLayout, HarnessReport, OperationName } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { minimalEnv } from '../../shared/env.ts';
import { runProcess, type ProcessResult } from '../../shared/process.ts';
import { runInstaller, scriptPolicyEnv } from './kit.ts';

export const WORKFLOW = '.claude/scripts/workflow/workflow.ps1';

export function detectHarness(root: string): HarnessDetection {
  const has = (rel: string) => fs.existsSync(path.join(root, rel));
  const workflow = has(WORKFLOW);
  const layout: HarnessLayout = !workflow ? 'none' : has('.agents/harness/scopes.json') ? 'current' : 'earlier';
  const stamp = path.join(root, '.claude/harness-kit.version');
  const version = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').split(/\r?\n/)[0].trim() || null : null;
  return { layout, version, claudeWiring: has('.claude/settings.json'), codexWiring: has('.codex/hooks.json') };
}

// The only scripts the bridge will run: the project's workflow.ps1, or the kit's installer. Nothing from a request
// reaches an argument list.
export const OPERATIONS = {
  report: { args: ['report', '-Json'], label: 'Load harness report', json: true, writes: null, runsProjectCode: false, slow: false },
  doctor: { args: ['doctor', '-Json'], label: 'Run doctor', json: true, writes: null, runsProjectCode: false, slow: false },
  'tasks-check': { args: ['tasks', 'check'], label: 'Check task contracts', json: true, writes: null, runsProjectCode: false, slow: false },
  'handoff-validate': { args: ['handoff', 'validate'], label: 'Validate handoff streams', json: true, writes: null, runsProjectCode: false, slow: false },
  'check-index': { args: ['check-index'], label: 'Check the generated index', json: false, writes: null, runsProjectCode: false, slow: false },
  impact: { args: ['impact', '-Json'], label: 'Plan verification for current changes', json: true, writes: null, runsProjectCode: false, slow: false },
  'build-index': { args: ['build-index'], label: 'Rebuild the generated index', json: false, writes: '.agents/index.generated.json', runsProjectCode: false, slow: false },
  'sync-spec-index': { args: ['specs', 'sync-index'], label: 'Add the missing spec index rows', json: false, writes: 'rows in .agents/specs/README.md and SPEC-INDEX.md', runsProjectCode: false, slow: false },
  'verify-execute': { args: ['verify', '-Execute'], label: 'Run verification gates', json: false, writes: 'artifacts/workflow-runs/', runsProjectCode: true, slow: true },
  'verify-full': { args: ['verify', '-Execute', '-Full'], label: 'Run the full verification', json: false, writes: 'artifacts/workflow-runs/', runsProjectCode: true, slow: true },
  'install-kit': { args: [], label: 'Install the Agent Harness Kit', json: false, writes: 'AGENTS.md, CLAUDE.md, .agents/, .claude/ and .codex/ (existing files are kept)', runsProjectCode: false, slow: false, installer: 'install' },
  'update-kit': { args: ['-Update'], label: 'Update the Agent Harness Kit', json: false, writes: 'the kit engine in .claude/ and .codex/ (AGENTS.md and .agents/ are kept)', runsProjectCode: false, slow: false, installer: 'update' },
  'replace-kit': { args: ['-Replace'], label: 'Replace the old agent setup with the Agent Harness Kit', json: false, writes: 'a fresh kit, after moving the old agent setup into .harness-archive/<time>/ with an ARCHIVE.md (nothing is deleted)', runsProjectCode: false, slow: false, installer: 'replace' },
} as const satisfies Record<OperationName, { args: readonly string[]; label: string; json: boolean; writes: string | null; runsProjectCode: boolean; slow: boolean; installer?: 'install' | 'update' | 'replace' }>;

// The one constant command the kit's completion gate asks an agent to run; installing the kit lets that project allow it. `tasks accept <id>` varies per task and ERZA refuses a rule that wide for `sh`.
export const GATE_COMMAND_RULES = ['sh .claude/scripts/workflow/workflow verify -Execute'] as const;

export function isOperationName(value: unknown): value is OperationName {
  return typeof value === 'string' && Object.hasOwn(OPERATIONS, value);
}

export function requiresConfirmation(op: OperationName): boolean {
  return OPERATIONS[op].writes !== null || OPERATIONS[op].runsProjectCode;
}

// On Windows a piped pwsh writes in the console code page, which turns Arabic and other non-Latin text into '?'.
// The outer pwsh switches the shared console to UTF-8, then runs the script with -File so its exit code is exact.
// The command text is a constant: both paths travel in environment variables, because PowerShell also treats curly
// quotes as quotes and a folder name can contain them. The operation arguments are allowlist constants.
export const WRAPPER_COMMAND = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & $env:ACC_WORKFLOW_PWSH -NoProfile -NonInteractive -File $env:ACC_WORKFLOW_SCRIPT @args; exit $LASTEXITCODE';

export function workflowInvocation(pwsh: string, root: string, args: readonly string[], platform: NodeJS.Platform = process.platform, base: NodeJS.ProcessEnv = process.env): { args: string[]; env: NodeJS.ProcessEnv } {
  const script = path.join(root, WORKFLOW);
  if (platform !== 'win32') return { args: ['-NoProfile', '-NonInteractive', '-File', script, ...args], env: base };
  return {
    args: ['-NoProfile', '-NonInteractive', '-Command', `& { ${WRAPPER_COMMAND} }`, ...args],
    env: { ...base, ...scriptPolicyEnv(pwsh), ACC_WORKFLOW_PWSH: pwsh, ACC_WORKFLOW_SCRIPT: script },
  };
}

export async function runWorkflow(config: Config, root: string, op: OperationName, signal?: AbortSignal): Promise<ProcessResult> {
  const spec = OPERATIONS[op];
  if ('installer' in spec) return runInstaller(config, root, spec.args, spec.installer === 'install', signal);
  return runWorkflowArgs(config, root, spec.args, spec.slow ? config.verifyTimeoutMs : config.diagnosticTimeoutMs, signal);
}

// For callers that build their own arguments: each must be a constant or a value the caller has validated.
export function runWorkflowArgs(config: Config, root: string, args: readonly string[], timeoutMs: number, signal?: AbortSignal): Promise<ProcessResult> {
  const invocation = workflowInvocation(config.pwsh, root, args, process.platform, minimalEnv(process.env, config.agentEnvBase));
  return runProcess(config.pwsh, invocation.args, { env: invocation.env, cwd: root, timeoutMs, signal, outputLimitChars: config.outputLimitChars });
}

export function parseJsonOutput(stdout: string): unknown {
  const text = stdout.replace(/^﻿/, '').trim();
  const start = text.search(/[[{]/);
  if (start < 0) return undefined;
  try { return JSON.parse(text.slice(start)); } catch { return undefined; }
}

// PowerShell writes a one-element array as a bare value and an empty one as null; the UI always gets arrays.
const list = <T extends z.ZodType>(item: T) => z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(item));
const text = z.preprocess((v) => (v == null ? '' : String(v)), z.string());
const optionalText = z.preprocess((v) => (v == null || v === '' ? null : String(v)), z.string().nullable());

const evidenceSchema = z.object({
  status: z.enum(['none', 'failed', 'fresh', 'stale', 'unknown']).catch('unknown'),
  when: optionalText.catch(null),
  recorded: optionalText.catch(null),
  current: optionalText.catch(null),
});

// An older kit sends no claim; that reads as unclaimed.
const claimSchema = z.object({
  agent: text,
  model: optionalText.catch(null),
  session: optionalText.catch(null),
  parent: optionalText.catch(null),
  claimed: optionalText.catch(null),
  expires: optionalText.catch(null),
  stale: z.boolean().catch(false),
}).nullable().catch(null);

export const reportSchema = z.object({
  repository: text,
  generated: text,
  branch: optionalText,
  head: optionalText,
  kit: optionalText,
  doctor: z.object({
    passed: z.boolean(),
    errors: list(z.string()),
    warnings: list(z.string()),
    checked: z.record(z.string(), z.number()).catch({}),
  }),
  tasks: list(z.object({
    id: text,
    title: text,
    state: text,
    owner: text,
    evidence: evidenceSchema,
    tokens: z.number().nullable().catch(null),
    budget: z.number().nullable().catch(null),
    claim: claimSchema,
  })),
  handoff: list(z.object({ id: text, status: text, owner: text, next: text, updated: text, stale: z.boolean().catch(false) })),
  verification: z.object({
    started: text,
    head: optionalText,
    passed: z.boolean(),
    evidence: z.enum(['fresh', 'stale', 'unknown']).catch('unknown'),
    results: list(z.object({ operation: text, command: text, passed: z.boolean(), seconds: z.number().nullable().catch(null) })),
    skipped: list(z.object({ command: text, why: text })),
  }).nullable().catch(null),
  knowledge: z.object({
    files: z.number(),
    lines: z.number().nullable().catch(null),
    unreachable: list(z.string()),
    largest: list(z.object({ path: text, lines: z.number() })),
    maxLines: z.number().nullable().catch(null),
  }),
  hooks: list(z.object({ script: text, event: text, claude: z.boolean(), codex: z.boolean() })),
});

// Compile-time guard: the validated shape and the shared contract must stay identical.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const schemaMatchesContract: Same<z.infer<typeof reportSchema>, HarnessReport> = true;
void schemaMatchesContract;

export class HarnessOutputError extends Error {}

export function parseReport(stdout: string): HarnessReport {
  const raw = parseJsonOutput(stdout);
  if (raw === undefined) throw new HarnessOutputError('workflow.ps1 report -Json printed no JSON.');
  const parsed = reportSchema.safeParse(raw);
  if (!parsed.success) throw new HarnessOutputError(`workflow.ps1 report -Json printed JSON this version does not understand: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

// A project-declared install command, run by PowerShell in the folder with the same env allowlist as the workflow runs (so no NODE_ENV).
export function runInstallCommand(config: Config, cwd: string, command: string, timeoutMs: number): Promise<ProcessResult> {
  return runProcess(config.pwsh, ['-NoProfile', '-NonInteractive', '-Command', command], { env: minimalEnv(process.env, config.agentEnvBase), cwd, timeoutMs, outputLimitChars: config.outputLimitChars });
}
