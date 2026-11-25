import { claimsDone, type HarnessDetection, type HarnessReport, type OperationName, type OperationStatus, type Status, type TaskSummary } from '../../../../contracts/api.ts';
import type { ProcessResult } from '../../shared/process.ts';
import { archivedTo } from './kit.ts';

// One vocabulary for every status the UI shows. Absence is never a pass: it is unknown, not tested or not configured.

export function harnessStatus(detection: HarnessDetection): Status {
  if (detection.layout === 'none') return 'not-configured';
  if (detection.layout === 'earlier') return 'warning';
  return 'configured';
}

export function doctorStatus(report: HarnessReport | null | undefined): Status {
  if (!report) return 'unknown';
  if (!report.doctor.passed) return 'failed';
  return report.doctor.warnings.length > 0 ? 'warning' : 'verified';
}

export function verificationStatus(v: HarnessReport['verification']): Status {
  if (!v) return 'not-tested';
  if (!v.passed) return 'failed';
  if (v.evidence === 'stale') return 'stale';
  if (v.evidence === 'unknown') return 'unknown';
  return 'verified';
}

// Wiring present is "configured"; only a hook seen firing in a session is "observed". Neither is "verified".
export function hookStatus(wired: boolean, observed: boolean): Status {
  if (!wired) return 'not-configured';
  return observed ? 'observed' : 'configured';
}

export function summarizeTasks(report: HarnessReport | null | undefined): TaskSummary | null {
  if (!report) return null;
  const byState: Record<string, number> = {};
  let needsEvidence = 0;
  for (const t of report.tasks) {
    byState[t.state] = (byState[t.state] ?? 0) + 1;
    if (claimsDone(t.state) && t.evidence.status !== 'fresh') needsEvidence++;
  }
  return { total: report.tasks.length, byState, blocked: byState.blocked ?? 0, needsEvidence };
}

export interface OperationVerdict { status: OperationStatus; message: string }

// Exit code 1 from workflow.ps1 means "the check found problems"; anything else that is not 0 means it could not run.
export function classifyOperation(op: OperationName, result: ProcessResult, tool: string): OperationVerdict {
  switch (result.outcome) {
    case 'not-found': return { status: 'not-installed', message: `${tool} was not found. Install PowerShell 7 (winget install Microsoft.PowerShell), or set ACC_PWSH to the PowerShell you have.` };
    case 'spawn-error': return { status: 'error', message: `Could not start ${tool}: ${result.error ?? 'unknown error'}` };
    case 'timeout': return { status: 'timeout', message: `${op} did not finish within its time limit and was stopped.` };
    case 'cancelled': return { status: 'cancelled', message: `${op} was cancelled.` };
  }
  if (result.exitCode === 0 && op === 'replace-kit') {
    // The message is what the screen and the audit log show, so the archive's place is in it.
    const archive = archivedTo(result.stdout);
    return { status: 'passed', message: archive ? `replace-kit passed; the old agent setup is in ${archive}` : 'replace-kit passed; there was no old agent setup to archive.' };
  }
  if (result.exitCode === 0) return { status: 'passed', message: `${op} passed.` };
  if (result.exitCode === 1) return { status: 'failed', message: `${op} reported problems (exit code 1).` };
  const nothingRan = /^NOTHING RAN: (.*)$/m.exec(result.stdout)?.[1];
  if (nothingRan) return { status: 'error', message: `${op} ran nothing: ${nothingRan}` };
  return { status: 'error', message: `${op} exited with code ${result.exitCode}; see ${result.stderr.trim() ? 'stderr' : 'the output'}.` };
}
