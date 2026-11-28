import path from 'node:path';
import type { Audit } from '../../../shared/audit.ts';
import { redactSecrets } from '../../../shared/redact.ts';
import type { ProcessResult } from '../../../shared/process.ts';
import type { KitSource, WorkExchangePort } from '../../board/index.ts';
import { installSteps } from './host-install.ts';
import type { HostCheck, ProjectBindings } from './project-port.ts';

export interface HostCheckPort {
  enabled(projectId: string): boolean;
  copy(projectId: string, branch: string): Promise<{ cwd: string; release: () => Promise<void> } | null>;
  changed(projectId: string, branch: string, paths: string[]): Promise<string[] | null>;
  kit(cwd: string, args: string[], timeoutMs: number): Promise<ProcessResult>;
  read(cwd: string, file: string): string | null;
  keep?(projectId: string, copy: string, branch: string, files: string[], message: string): Promise<string | null>;
  install(cwd: string, command: string, workingDirectory: string, timeoutMs: number): Promise<ProcessResult>;
  timeoutMs: number;
  installTimeoutMs: number;
  evidenceChars: number;
}

// What decides which commands run: the task's contract.json, the kit's scripts and its scope settings.
const KIT_PATHS = ['.claude/scripts/workflow', '.agents/harness'];

const evidenceOf = (report: string | null, fallback: string, chars: number): string => {
  const section = report ? /^## Evidence[\s\S]*?(?=^## |(?![\s\S]))/m.exec(report)?.[0] : undefined;
  const text = redactSecrets((section ?? fallback).trim()).text;
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text;
};

// Runs the kit's own `tasks accept` for a card's task on the run branch, in a throwaway copy of it that is never the person's checkout.
export function hostCheck(s: { port: HostCheckPort; board: Pick<WorkExchangePort, 'get'>; kit: KitSource; runBranch: (runId: string) => string; audit: Audit }): NonNullable<ProjectBindings['hostCheck']> {
  const { port } = s;
  return async ({ runId, projectId, cardId }) => {
    const ref = (await s.board.get(projectId, cardId))?.links.task;
    const task = ref ? s.kit.find(projectId, ref) : null;
    if (!ref || !task?.accept.length) return { outcome: 'none' };
    if (!port.enabled(projectId)) return { outcome: 'off', ref, commands: task.accept };
    const refuse = (why: string): HostCheck => { s.audit({ actor: 'app', area: 'workflows', action: 'host check refused', projectId, detail: `run ${runId}: ${ref}: ${why}`, outcome: 'refused' }); return { outcome: 'refused', ref, why }; };
    const folder = path.posix.dirname(task.contract);
    const branch = s.runBranch(runId);
    const changed = await port.changed(projectId, branch, [`${folder}/contract.json`, ...KIT_PATHS]);
    if (changed === null) return refuse('git could not compare the run branch with the branch it started from, so nothing was run.');
    if (changed.length) return refuse(`The agents changed ${changed.slice(0, 5).join(', ')}, which decide what the host check runs. A person must look at that change; nothing was run.`);
    const copy = await port.copy(projectId, branch);
    if (!copy) return refuse('The run branch does not exist, so nothing was run.');
    try {
      const contractJson = port.read(copy.cwd, `${folder}/contract.json`);
      if (contractJson === null) return refuse('The task has no contract.json on the run branch; host checks need one, so nothing was run.');
      for (const step of installSteps(port.read(copy.cwd, '.agents/harness/scopes.json'), contractJson, task.writes)) {
        const ran = await port.install(copy.cwd, step.command, step.workingDirectory, port.installTimeoutMs);
        if (ran.outcome === 'exited' && ran.exitCode === 0) continue;
        s.audit({ actor: 'app', area: 'workflows', action: 'host check install failed', projectId, detail: `run ${runId}: ${ref}: ${step.name}`, outcome: ran.outcome });
        const why = redactSecrets(`${ran.stderr}
${ran.stdout}`.trim() || ran.error || ran.outcome).text;
        return { outcome: 'failed', ref, evidence: `Install \`${step.command}\` (${step.name}, in ${step.workingDirectory}) ${ran.outcome === 'timeout' ? 'did not finish in time' : 'failed'}, so the acceptance commands were not run.
${why.slice(-port.evidenceChars)}` };
      }
      const done = await port.kit(copy.cwd, ['tasks', 'accept', ref], port.timeoutMs);
      const outcome = done.outcome === 'timeout' ? 'timeout' : done.outcome === 'exited' && done.exitCode === 0 ? 'passed' : done.outcome === 'exited' && done.exitCode === 1 ? 'failed' : null;
      s.audit({ actor: 'app', area: 'workflows', action: 'host check run', projectId, detail: `run ${runId}: ${ref} on ${branch}`, outcome: outcome ?? 'not run' });
      if (outcome === 'timeout') return { outcome, ref };
      const evidence = evidenceOf(port.read(copy.cwd, `${folder}/REPORT.md`), `${done.stdout}\n${done.stderr}`, port.evidenceChars);
      if (!outcome) return { outcome: 'refused', ref, why: `The kit could not run the task's acceptance: ${evidence || done.error || done.outcome}` };
      if (outcome !== 'passed' || !port.keep) return { outcome, ref, evidence };
      const kept = await port.keep(projectId, copy.cwd, branch, [`${folder}/REPORT.md`], `Record host check evidence for ${ref}

The kit's tasks accept passed on this computer for run ${runId}; this commit carries only the task's REPORT.md so merging the run branch brings the proof along.`);
      s.audit({ actor: 'app', area: 'workflows', action: kept === null ? 'host check evidence kept' : 'host check evidence not kept', projectId, detail: `run ${runId}: ${ref} on ${branch}${kept ? `: ${kept}` : ''}`, outcome: kept === null ? 'committed' : 'not committed' });
      return { outcome, ref, evidence: kept === null ? evidence : `${evidence}
(The evidence could not be committed to the run branch: ${kept}.)` };
    } finally { await copy.release(); }
  };
}
