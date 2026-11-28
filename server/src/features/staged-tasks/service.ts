import fs from 'node:fs';
import path from 'node:path';
import type { KitTaskView } from '../../../../contracts/board.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import type { ProcessResult } from '../../shared/process.ts';
import { isCardBranch } from '../board/index.ts';
import type { Git } from '../isolation/index.ts';
import { OPEN_FILE, opensNow, STAGED_FILE, stagedTasks, type StagedTask } from './find.ts';

export interface StagedPorts {
  config: Config;
  git: Git;
  kit: (cwd: string, args: string[], timeoutMs: number) => Promise<ProcessResult>;
  project: (id: string) => { path: string; openStaged?: boolean } | undefined;
  task: (projectId: string, ref: string) => KitTaskView | null;
  refresh: (projectId: string) => Promise<void>;
  note: (n: { title: string; message: string; projectId: string }) => void;
  audit: Audit;
}

const ran = (r: ProcessResult) => r.outcome === 'exited' && r.exitCode === 0;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const said = (r: ProcessResult) => {
  try { const errors = (JSON.parse(r.stdout) as { errors?: unknown }).errors; if (Array.isArray(errors) && errors.length) return errors.join('; '); } catch { /* not the kit's JSON */ }
  return (r.stderr || r.stdout || r.error || r.outcome).trim().split(/\r?\n/).slice(-6).join(' ');
};

// Opens staged kit tasks whose needs are done: the rename, the kit's own check, one commit on the base branch.
export class StagedOpener {
  private readonly p: StagedPorts;
  private lock: Promise<unknown> = Promise.resolve();
  private readonly failed = new Map<string, string>();
  constructor(ports: StagedPorts) { this.p = ports; }

  // Another git process holding the index lock is passing; the lock file itself is never touched.
  private readonly git: Git = async (cwd, args, limit) => {
    const { git, config } = this.p;
    let result = await git(cwd, args, limit);
    for (let i = 0; i < config.stagedGitRetries && !ran(result) && /index\.lock/.test(`${result.stderr}${result.stdout}`); i++) {
      await sleep(config.stagedGitRetryMs);
      result = await git(cwd, args, limit);
    }
    return result;
  };

  open(projectId: string): Promise<string[]> {
    const next = this.lock.then(() => this.run(projectId));
    this.lock = next.catch(() => undefined);
    return next.catch((e: unknown) => this.fail(projectId, [], `unexpected error: ${(e as Error).message}`));
  }

  private async run(projectId: string): Promise<string[]> {
    const { config } = this.p;
    const { git } = this;
    const project = this.p.project(projectId);
    if (!project?.openStaged) return [];
    const root = project.path;
    const ready = stagedTasks(root, config.fileLimitChars, config.boardKitTasksMax)
      .filter((t) => opensNow(t, (ref) => this.p.task(projectId, ref)) && !fs.existsSync(path.join(root, t.folder, OPEN_FILE)));
    if (!ready.length) return [];
    const head = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const branch = ran(head) ? head.stdout.trim() : '';
    if (!branch || branch === 'HEAD' || isCardBranch(config, branch)) return [];
    const status = await git(root, ['status', '--porcelain']);
    if (!ran(status) || status.stdout.trim()) return [];
    return this.apply(projectId, root, branch, ready);
  }

  private async apply(projectId: string, root: string, branch: string, tasks: StagedTask[]): Promise<string[]> {
    const { config } = this.p;
    const { git } = this;
    const refs = tasks.map((t) => t.ref);
    const pairs = tasks.map((t) => [`${t.folder}/${STAGED_FILE}`, `${t.folder}/${OPEN_FILE}`] as const);
    const undo = async () => {
      await git(root, ['reset', '-q', 'HEAD', '--', ...pairs.flat()]);
      for (const [from, to] of pairs) if (fs.existsSync(path.join(root, to))) fs.renameSync(path.join(root, to), path.join(root, from));
    };
    for (const [from, to] of pairs) {
      const moved = await git(root, ['mv', '--', from, to]);
      if (!ran(moved)) { await undo(); return this.fail(projectId, refs, `git could not rename ${from}: ${said(moved)}`); }
    }
    const check = await this.p.kit(root, ['tasks', 'check'], config.scopeKitTimeoutMs);
    if (!ran(check)) { await undo(); return this.fail(projectId, refs, `the kit's task check failed after opening them, so nothing was kept: ${said(check)}`); }
    const message = `Open staged kit tasks: ${refs.join(', ')}\n\nTheir dependencies are done; ERZA renamed ${STAGED_FILE} to ${OPEN_FILE}.\nCheck: workflow tasks check passed.`;
    const committed = await git(root, ['commit', '-q', '-m', message]);
    if (!ran(committed)) { await undo(); return this.fail(projectId, refs, `git refused the commit: ${said(committed)}`); }
    this.failed.delete(projectId);
    await this.p.refresh(projectId).catch(() => undefined);
    this.p.audit({ actor: 'app', area: 'board', action: 'staged tasks opened', projectId, detail: `${refs.join(', ')} on ${branch}`.slice(0, config.auditDetailChars), outcome: 'opened' });
    return refs;
  }

  private fail(projectId: string, refs: string[], why: string): string[] {
    const key = `${refs.join(',')}:${why}`;
    if (this.failed.get(projectId) === key) return [];
    this.failed.set(projectId, key);
    this.p.note({ title: 'Staged tasks were not opened', message: `${refs.join(', ') || 'Staged tasks'}: ${why}`, projectId });
    this.p.audit({ actor: 'app', area: 'board', action: 'staged tasks not opened', projectId, detail: `${refs.join(', ')}: ${why}`.slice(0, this.p.config.auditDetailChars), outcome: 'failed' });
    return [];
  }
}
