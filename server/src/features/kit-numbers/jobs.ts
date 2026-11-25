import os from 'node:os';
import type { ScheduleJob } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { driftReport, hasKitNumbers } from './commands.ts';
import type { DocDrafts } from './drafts.ts';
import type { NumbersProject } from './numbers.ts';
import type { WeeklyReports } from './weekly.ts';

export interface JobResult { ok: boolean; text: string }

// The person approving, named as git names them in that repository, else as the machine does.
export async function approver(config: Config, root: string): Promise<string> {
  const run = await runProcess(config.git, ['-C', root, 'config', 'user.name'], { cwd: root, timeoutMs: config.diagnosticTimeoutMs, outputLimitChars: config.fileLimitChars });
  const name = run.outcome === 'exited' && run.exitCode === 0 ? run.stdout.trim() : '';
  return name || os.userInfo().username;
}

// What a schedule runs in place of an agent session.
export class KitJobs {
  private readonly config: Config;
  private readonly drafts: DocDrafts;
  private readonly weekly: WeeklyReports;

  constructor(config: Config, drafts: DocDrafts, weekly: WeeklyReports) {
    this.config = config;
    this.drafts = drafts;
    this.weekly = weekly;
  }

  async run(job: ScheduleJob, project: NumbersProject): Promise<JobResult> {
    try {
      if (job === 'weekly-report') {
        const r = await this.weekly.write(project);
        return { ok: true, text: `Weekly report written by ${r.model}: ${r.text}` };
      }
      if (!hasKitNumbers(project.path)) return { ok: false, text: 'The kit here is older than 2.0 and has no drift check. Update the kit first.' };
      const drift = await driftReport(this.config, project.path);
      if (!drift.findings.length) return { ok: true, text: `No drift since ${drift.since}: the ${drift.docs.length} doc(s) the scopes name and AGENTS.md match the code.` };
      const { drafted, skipped } = await this.drafts.draft(project.id, project.path, drift);
      const rest = skipped.length ? ` Not drafted: ${skipped.join(' ')}` : '';
      return { ok: true, text: `${drift.findings.length} drift finding(s) since ${drift.since}, written to ${drift.written}. ${drafted} doc change(s) drafted and waiting in the Inbox for your approval.${rest}` };
    } catch (error) {
      return { ok: false, text: (error as Error).message };
    }
  }
}
