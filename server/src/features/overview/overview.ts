import { claimsDone, type Attention, type HarnessReport, type OverviewResponse, type ProjectSummary, type Status } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { briefOperation, contextFileChecks, detectHarness, doctorStatus, harnessStatus, hookStatus, summarizeTasks, verificationStatus, type OperationRunner } from '../harness/index.ts';
import { readGitState, type ProjectRecord } from '../projects/index.ts';
import type { SessionManager } from '../sessions/index.ts';

export interface OverviewDeps { config: Config; operations: OperationRunner; sessions: SessionManager }

// Wired in settings and named by the kit's report: configured. No report yet: unknown, never configured by default.
export function wiringStatus(file: boolean, report: HarnessReport | null, runtime: 'claude' | 'codex', observed: boolean): Status {
  if (!file) return hookStatus(false, false);
  if (!report) return 'unknown';
  return hookStatus(report.hooks.length > 0 && report.hooks.every((h) => h[runtime]), observed);
}

export function attention(report: HarnessReport | null): Attention[] {
  if (!report) return [];
  const items: Attention[] = [];
  // Each doctor error is listed once, in its own panel; here it is one pointer.
  const n = report.doctor.errors.length;
  if (n > 0) items.push({ severity: 'error', area: 'doctor', text: `Doctor reports ${n} error${n === 1 ? '' : 's'}; each is listed under Doctor errors.` });
  for (const t of report.tasks) {
    if (t.state === 'blocked') items.push({ severity: 'warning', area: 'tasks', text: `${t.id} is blocked: ${t.title}`, ref: t.id });
    // Same rule as the kit's tasks check: once done, later merged work may move the same files, so only missing or failed proof counts.
    const doneExempt = t.state === 'done' && (t.evidence.status === 'stale' || t.evidence.status === 'unknown');
    if (claimsDone(t.state) && t.evidence.status !== 'fresh' && !doneExempt) {
      items.push({ severity: t.evidence.status === 'unknown' ? 'warning' : 'error', area: 'evidence', text: `${t.id} is in ${t.state} with ${t.evidence.status} evidence`, ref: t.id });
    }
  }
  for (const h of report.handoff) {
    if (h.status === 'waiting-owner') items.push({ severity: 'warning', area: 'handoff', text: `${h.id} waits on ${h.owner}: ${h.next}`, ref: h.id });
    if (h.stale) items.push({ severity: 'warning', area: 'handoff', text: `${h.id} has not been updated since ${h.updated}`, ref: h.id });
  }
  if (report.verification && !report.verification.passed) items.push({ severity: 'error', area: 'verification', text: 'The last verification run failed.' });
  else if (report.verification?.evidence === 'stale') items.push({ severity: 'warning', area: 'verification', text: 'The last verification run is for code that has changed since.' });
  return items;
}

export async function buildOverview({ config, operations, sessions }: OverviewDeps, p: ProjectRecord): Promise<OverviewResponse> {
  const detection = detectHarness(p.path);
  const cached = operations.report(p.id);
  const observed = sessions.hooksObserved(p.id);
  return {
    project: p,
    git: await readGitState(config, p.path),
    harness: { ...detection, status: harnessStatus(detection) },
    report: cached.report,
    reportAt: cached.at,
    reportError: cached.error,
    statuses: {
      doctor: doctorStatus(cached.report),
      verification: cached.report ? verificationStatus(cached.report.verification) : 'unknown',
      claudeHooks: wiringStatus(detection.claudeWiring, cached.report, 'claude', observed !== null),
      codexHooks: wiringStatus(detection.codexWiring, cached.report, 'codex', false),
    },
    hooksObserved: observed,
    tasks: summarizeTasks(cached.report),
    attention: [...attention(cached.report), ...contextFileChecks(p.path, config)],
    operations: operations.history(p.id).map((r) => briefOperation(r, config.listOutputChars)),
    activeSessions: sessions.runningCount(p.id),
  };
}

// The one-line state of each registered folder that the project list and rail show.
export async function projectSummary({ config, operations, sessions }: OverviewDeps, p: ProjectRecord, exists: boolean): Promise<Omit<ProjectSummary, 'exists'>> {
  // General work is a folder and nothing more: no git and no harness is looked for, so neither tool is needed.
  if (p.kind === 'general') return { harness: null, git: null, report: null, activeSessions: sessions.runningCount(p.id) };
  const detection = exists ? detectHarness(p.path) : null;
  const report = operations.report(p.id).report;
  return {
    harness: detection ? { ...detection, status: harnessStatus(detection) } : null,
    git: exists ? await readGitState(config, p.path) : null,
    report: report ? { doctor: doctorStatus(report) } : null,
    activeSessions: sessions.runningCount(p.id),
  };
}
