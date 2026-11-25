import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { KitEventCounts, KitGitCounts } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isoDay } from '../../shared/time.ts';
import { parseJsonOutput, runWorkflowArgs } from '../harness/index.ts';

// Kit 2.0 and later carry these commands; an older kit has neither metrics, drift nor proposals.
export const hasKitNumbers = (root: string): boolean => fs.existsSync(path.join(root, '.claude/scripts/workflow/metrics/MetricsReport.ps1'));

const count = z.preprocess((v) => (v == null ? 0 : Number(v)), z.number()).catch(0);
const day = z.preprocess((v) => (v == null ? '' : String(v)), z.string()).catch('');
const gitSchema = z.object({ since: day, until: day, days: count, commits: count, docsOnly: count, fixLike: count, withCheck: count, notRun: count });
const eventsSchema = z.object({
  sessions: count, gateBlocks: count, blocksThenPassed: count, checks: count, checksPassed: count, checksFailed: count,
  acceptPassed: count, acceptFailed: count, driftFindings: count, proposalsCreated: count, proposalsAccepted: count, proposalsRejected: count,
  failOpen: count, commitRefusals: count,
});
const reportSchema = z.object({ since: day, events: eventsSchema, git: gitSchema, baseline: gitSchema.nullable().catch(null) });
// PowerShell writes a one-element array as a bare value and an empty one as null.
const lines = z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(z.string()));
const driftSchema = z.object({ since: day, docs: lines, findings: lines, written: z.string().nullable().catch(null) });

export interface KitReport { since: string; events: KitEventCounts; git: KitGitCounts; baseline: KitGitCounts | null }
export interface DriftResult { since: string; docs: string[]; findings: string[]; written: string | null }

async function kitJson(config: Config, root: string, args: string[]): Promise<unknown> {
  const run = await runWorkflowArgs(config, root, args, config.diagnosticTimeoutMs);
  const said = (run.stderr || run.stdout).trim().slice(0, config.scheduleSummaryChars);
  if (run.outcome !== 'exited' || run.exitCode !== 0) throw new Error(`workflow ${args[0]} ${run.outcome === 'exited' ? `exited with ${run.exitCode}` : run.outcome}${said ? `: ${said}` : ''}`);
  const parsed = parseJsonOutput(run.stdout);
  if (parsed === undefined) throw new Error(`workflow ${args[0]} printed no JSON${said ? `: ${said}` : ''}`);
  return parsed;
}

// since: yyyy-mm-dd, built by the caller from a number of days.
export async function metricsReport(config: Config, root: string, since: string): Promise<KitReport> {
  return reportSchema.parse(await kitJson(config, root, ['metrics', 'report', '-Since', since, '-Json']));
}

export async function driftReport(config: Config, root: string): Promise<DriftResult> {
  return driftSchema.parse(await kitJson(config, root, ['drift', '-Since', isoDay(config.driftDays), '-Json']));
}

// The kit moves the file and records the decision; a name is only passed on when it is a file in the inbox now.
export async function decideProposal(config: Config, root: string, file: string, decision: 'accept' | 'reject'): Promise<void> {
  const leaf = path.basename(file);
  if (!/^[\w.-]+\.md$/.test(leaf) || !fs.existsSync(path.join(root, '.agents/proposals/inbox', leaf))) throw new Error(`No proposal named ${leaf} is waiting in .agents/proposals/inbox/.`);
  const run = await runWorkflowArgs(config, root, ['proposals', decision, leaf], config.diagnosticTimeoutMs);
  if (run.outcome !== 'exited' || run.exitCode !== 0) throw new Error(`workflow proposals ${decision} failed: ${(run.stderr || run.stdout).trim().slice(0, config.scheduleSummaryChars)}`);
}

export { isoDay };
