import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IsolatedWorktree, IsolationResponse, IsolationReview, OrphanWorktree } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { gitStamp } from '../../shared/git-stamp.ts';
import { HttpError } from '../../shared/http.ts';
import { caseInsensitiveFs, isWithin } from '../../shared/paths.ts';
import { countPerf } from '../../shared/perf-counters.ts';
import type { Store } from '../../shared/store.ts';
import { slug } from '../../shared/text.ts';
import type { ProjectRecord } from '../projects/index.ts';
import { gitRunner, ok, readGitdir, said, worktreeGit, type Git } from './git.ts';
import { IsolationRecords } from './records.ts';
import { readReview } from './review.ts';
import { seedBuildOutputs } from './seed.ts';
import { keepReason, type FinishedCheck } from './reclaim.ts';
import { carryUncommitted } from './uncommitted.ts';
import { runBranchCopy, throwawayCopy, type CopyPlace, type DisposableCopy } from './throwaway.ts';
import { branchWords, cwdIn, type CardBranch } from './names.ts';

export { branchWords, type CardBranch } from './names.ts';

const norm = (p: string) => (caseInsensitiveFs ? path.resolve(p).toLowerCase() : path.resolve(p));

export interface KnownProject { id: string; path: string }

// Sessions that run in their own git worktree, on their own branch, in a folder ERZA owns outside every project.
// Nothing here forces, resets the main checkout or pushes.
export class Isolation {
  private readonly config: Config;
  private readonly git: Git;
  private readonly records: IsolationRecords;
  private readonly audit: Audit;
  private readonly projects: () => KnownProject[];
  private readonly clean = new Map<string, { stamp: string; at: number; value: boolean }>();
  private preparing: Promise<unknown> = Promise.resolve();
  private disposable = 0;
  private readonly locks = new Map<string, Promise<unknown>>();
  private finished: FinishedCheck = () => false;

  constructor(config: Config, store: Store, audit: Audit = () => {}, projects: () => KnownProject[] = () => []) {
    this.config = config;
    this.projects = projects;
    this.git = gitRunner(config);
    this.records = new IsolationRecords(store);
    this.audit = audit;
  }

  // One at a time: the copy limit is counted before several awaits and recorded after them.
  // A runId reuses that run's active copy (reused: true), so a workflow item's steps share one.
  prepare(project: ProjectRecord, name: string, card?: CardBranch, include = false, runId?: string): Promise<{ sessionId: string; cwd: string; reused?: true }> {
    const next = this.preparing.then(() => this.prepareNow(project, name, card, include, runId));
    this.preparing = next.catch(() => undefined);
    return next;
  }

  private async prepareNow(project: ProjectRecord, name: string, card: CardBranch | undefined, include: boolean, runId?: string): Promise<{ sessionId: string; cwd: string; reused?: true }> {
    const held = runId ? this.records.all().find((w) => w.runId === runId && w.projectId === project.id && w.state === 'active') : undefined;
    if (held) return { sessionId: held.sessionId, cwd: cwdIn(held.repo, held.path, project.path), reused: true };
    const { dir, repo } = await this.repoFor(project);
    const head = await this.git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    if (!ok(head)) throw new HttpError(`${project.name} has no commit yet, and a separate copy starts from one. Commit once, then try again.`, 409);

    const [current, status] = await Promise.all([this.git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']), this.git(repo, ['status', '--porcelain'])]);
    const sessionId = randomUUID();
    const short = sessionId.slice(0, 8);
    const named = branchWords(name, this.config.isolationSlugChars);
    const branch = card?.branch ?? `erza/${short}${named ? `-${named}` : ''}`;
    if (card) await this.checkCardBranches(repo, card);
    const folder = path.join(dir, `${slug(project.name, this.config.isolationSlugChars) || 'project'}-${short}`);
    fs.mkdirSync(dir, { recursive: true });
    const exists = async (ref: string) => ok(await this.git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${ref}^{commit}`]));
    if (card?.from && !(await exists(card.from))) await this.git(repo, ['branch', card.from, head.stdout.trim()]);
    const start = card?.from ?? head.stdout.trim();
    const resumed = !!card && await exists(branch);
    const tip = await this.git(repo, ['rev-parse', `${resumed ? branch : start}^{commit}`]);
    const base = ok(tip) ? tip.stdout.trim() : head.stdout.trim();
    const add = await this.git(repo, resumed ? ['worktree', 'add', folder, branch] : ['worktree', 'add', '-b', branch, folder, start]);
    if (!ok(add)) throw new HttpError(`git could not make the separate copy: ${said(add)}`, 500);
    let carried = '';
    if (include && !resumed) {
      try { const c = await carryUncommitted(this.git, this.config, repo, folder); carried = `, ${c.copied} uncommitted files carried over${c.left.length ? ` (${c.left.length} left behind: protected, large or not plain files)` : ''}`; }
      catch (error) { await this.git(repo, ['worktree', 'remove', '--force', folder]); await this.git(repo, ['branch', '-D', branch]); throw error; }
    }
    try {
      const seeded = await seedBuildOutputs(this.git, this.config, repo, folder);
      if (seeded.dirs.length) carried += `, ${seeded.files} build files seeded from ${seeded.dirs.length} folders${seeded.left.length ? ` (${seeded.left.length} left out)` : ''}`;
    } catch (error) { this.note('app', 'copy seed failed', project.id, sessionId, error instanceof Error ? error.message : String(error), 'failed'); }

    const baseBranch = card?.from ?? (ok(current) && current.stdout.trim() !== 'HEAD' ? current.stdout.trim() : null);
    const uncommittedAtStart = ok(status) ? status.stdout.split(/\r?\n/).filter(Boolean).length : 0;
    this.records.put({ sessionId, projectId: project.id, repo, path: folder, ...(readGitdir(folder) ? { gitdir: readGitdir(folder)! } : {}), ...(runId ? { runId } : {}), branch, base, baseBranch, createdAt: new Date().toISOString(), uncommittedAtStart, state: 'active', endedAt: null, note: null });
    this.note('person', 'copy created', project.id, sessionId, `${branch} from ${base.slice(0, 12)}${carried || (uncommittedAtStart ? `, ${uncommittedAtStart} uncommitted changes in the main checkout not copied` : '')}`, 'created');
    return { sessionId, cwd: cwdIn(repo, folder, project.path) };
  }

  // A detached copy at a workflow run's branch, for a step that checks what was merged there; null while the branch does not exist.
  async runCopy(project: ProjectRecord, branch: string, discard = false): Promise<DisposableCopy | null> {
    if (!branch.startsWith(`${this.config.boardBranchPrefix}/`)) throw new HttpError(`${branch} is not a card branch name.`, 400);
    return this.counted(await runBranchCopy(await this.place(project), branch, discard));
  }

  // A copy for a read-only step on a runtime that cannot be kept from writing; with a runId, a copy of that workflow item's own copy.
  async throwaway(project: ProjectRecord, runId?: string): Promise<DisposableCopy> {
    const held = runId ? this.records.all().find((w) => w.runId === runId && w.projectId === project.id && w.state === 'active') : undefined;
    return this.counted(await throwawayCopy(await this.place(project), held));
  }

  // Throwaway and run copies count against the copy limit until their release has run.
  private counted<T extends DisposableCopy | null>(copy: T): T {
    if (!copy) return copy;
    this.disposable++;
    let released = false;
    const release = copy.release;
    return { ...copy, release: async () => { try { await release(); } finally { if (!released) { released = true; this.disposable--; } } } };
  }

  // One merge, keep or discard at a time per session; the caller re-checks the session is idle inside.
  exclusive<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    const next = (this.locks.get(sessionId) ?? Promise.resolve()).then(run);
    const tail = next.catch(() => undefined);
    this.locks.set(sessionId, tail);
    void tail.then(() => { if (this.locks.get(sessionId) === tail) this.locks.delete(sessionId); });
    return next;
  }

  private async place(project: ProjectRecord): Promise<CopyPlace> {
    const { dir, repo } = await this.repoFor(project);
    return { config: this.config, git: this.git, audit: this.audit, dir, repo, projectId: project.id, projectName: project.name, projectPath: project.path };
  }

  private async repoFor(project: ProjectRecord): Promise<{ dir: string; repo: string }> {
    const dir = path.resolve(this.config.isolationDir);
    if (isWithin(path.resolve(project.path), dir)) throw new HttpError(`The folder for separate copies (${dir}) is inside the project. Set ACC_ISOLATION_DIR to a folder outside it.`, 409);
    const holder = this.projects().find((p) => isWithin(path.resolve(p.path), dir));
    if (holder) throw new HttpError(`The folder for separate copies (${dir}) is inside the registered project ${holder.path}. Set ACC_ISOLATION_DIR to a folder outside every project.`, 409);
    const top = await this.git(project.path, ['rev-parse', '--show-toplevel']);
    if (top.outcome === 'not-found') throw new HttpError(`git was not found ('${this.config.git}'), so no separate copy can be made.`, 409);
    if (!ok(top)) throw new HttpError(`${project.name} is not a git repository, so it cannot run in a separate copy. Start the session without that option.`, 409);
    if (this.records.all().filter((w) => w.state === 'active').length + this.disposable >= this.config.isolationWorktreeLimit) await this.reclaim();
    const active = this.records.all().filter((w) => w.state === 'active').length + this.disposable;
    if (active >= this.config.isolationWorktreeLimit) {
      const full = await this.atLimit();
      const shown = (full?.copies ?? []).slice(0, this.config.evidenceShown).map((c) => `${c.branch} (${c.why})`);
      const more = (full?.copies.length ?? 0) - shown.length;
      this.note('app', 'copy limit reached', project.id, undefined, `${active} of ${this.config.isolationWorktreeLimit}: ${shown.join('; ')}`, 'refused');
      throw new HttpError(`${active} separate copies exist, the limit is ${this.config.isolationWorktreeLimit}. None could be discarded automatically: ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}. Merge, keep or discard one from its session first.`, 409);
    }
    return { dir, repo: path.resolve(top.stdout.trim()) };
  }

  // Which sessions are over is the composition root's knowledge; until it says, no copy is ever reclaimed.
  reclaimWhen(finished: FinishedCheck): void { this.finished = finished; }

  // At the limit, a copy whose session is over, whose commits are all in the branch it came from and whose folder is clean has nothing to lose.
  private async reclaim(): Promise<void> {
    const git = this.git;
    for (const w of this.records.all().filter((c) => c.state === 'active')) {
      if (this.records.all().filter((c) => c.state === 'active').length + this.disposable < this.config.isolationWorktreeLimit) return;
      await this.exclusive(w.sessionId, async () => {
        const held = this.records.get(w.sessionId);
        if (!held || held.state !== 'active' || await keepReason(git, this.config, held, this.finished)) return;
        const done = await this.discard(w.sessionId, 'app');
        this.note('app', 'copy reclaimed at the limit', w.projectId, w.sessionId, `${w.branch}: session over, branch merged, folder clean. ${done.message}`, 'discarded');
      }).catch(() => undefined);
    }
  }

  // Null below the limit; at it, every copy with why it stays.
  async atLimit(): Promise<{ limit: number; since: string; copies: { branch: string; why: string }[] } | null> {
    const copies = this.active();
    if (copies.length + this.disposable < this.config.isolationWorktreeLimit) return null;
    const why = await Promise.all(copies.map(async (w) => (await keepReason(this.git, this.config, w, this.finished)) ?? 'merged and clean, safe to discard'));
    return { limit: this.config.isolationWorktreeLimit, since: copies.map((w) => w.createdAt).sort().at(-1) ?? new Date().toISOString(), copies: copies.map((w, i) => ({ branch: w.branch, why: why[i]! })) };
  }

  // Copies made for workflow item runs, for the integration step to check a branch against.
  branchesOf(sessionIds: readonly string[]): string[] { return this.records.all().filter((w) => sessionIds.includes(w.sessionId)).map((w) => w.branch); }
  ofRuns(runIds: readonly string[]): IsolatedWorktree[] { return this.records.all().filter((w) => w.runId && runIds.includes(w.runId)); }

  async uncommitted(project: ProjectRecord): Promise<number> {
    const status = await this.git(project.path, ['status', '--porcelain']);
    return ok(status) ? status.stdout.split(/\r?\n/).filter(Boolean).length : 0;
  }

  // A card's branch names come from the person's request: they must sit under the card prefix and be valid refs.
  private async checkCardBranches(repo: string, { branch, from }: CardBranch): Promise<void> {
    const prefix = `${this.config.boardBranchPrefix}/`;
    for (const name of [branch, ...(from ? [from] : [])]) {
      if (!name.startsWith(prefix) || !ok(await this.git(repo, ['check-ref-format', '--branch', name]))) throw new HttpError(`${name} is not a card branch name.`, 400);
    }
  }

  // The session made for this copy never started: the copy and its untouched branch go again.
  async release(sessionId: string): Promise<void> {
    const w = this.records.get(sessionId);
    if (!w) return;
    const removed = ok(await this.git(w.repo, ['worktree', 'remove', w.path]));
    if (removed) { await this.git(w.repo, ['branch', '-d', w.branch]); this.records.drop(sessionId); }
    this.note('app', 'copy released', w.projectId, sessionId, `${w.branch}: the session did not start`, removed ? 'removed' : 'left for cleanup');
  }

  worktreeGit(sessionId: string): Git | null {
    const w = this.records.get(sessionId);
    return w ? worktreeGit(this.config, w) : null;
  }

  // Copies whose changes still wait for a decision: merge, keep or discard.
  active(): IsolatedWorktree[] { return this.records.all().filter((w) => w.state === 'active'); }

  // Still at its starting commit with a clean folder: nothing to review. A copy git cannot read counts as changed.
  // The Inbox asks on every poll, so a watched copy is read once until its files, HEAD or index move (or gitMaxAgeMs passes).
  async untouched(w: IsolatedWorktree): Promise<boolean> {
    if (!fs.existsSync(w.path)) return false;
    const stamp = gitStamp(w.path, null);
    const held = this.clean.get(w.path);
    if (stamp !== null && held?.stamp === stamp && Date.now() - held.at < this.config.gitMaxAgeMs) return held.value;
    const value = await this.readUntouched(w);
    if (stamp !== null) this.clean.set(w.path, { stamp, at: Date.now(), value }); else this.clean.delete(w.path);
    return value;
  }

  private async readUntouched(w: IsolatedWorktree): Promise<boolean> {
    countPerf('worktree-status');
    const git = worktreeGit(this.config, w);
    const [head, status] = await Promise.all([git(w.path, ['rev-parse', 'HEAD']), git(w.path, ['status', '--porcelain'])]);
    return ok(head) && ok(status) && head.stdout.trim() === w.base && !status.stdout.trim();
  }

  async view(sessionId: string, settled: boolean): Promise<IsolationResponse> {
    const w = this.records.get(sessionId) ?? null;
    if (!w || w.state !== 'active' || !settled || !fs.existsSync(w.path)) return { worktree: w, review: null };
    const [changes, target] = await Promise.all([readReview(worktreeGit(this.config, w), this.config, w), this.target(w.repo)]);
    return { worktree: w, review: { ...changes, target } };
  }

  async merge(sessionId: string, title: string): Promise<{ worktree: IsolatedWorktree; message: string }> {
    const w = this.requireActive(sessionId);
    const target = await this.target(w.repo);
    if (target.problem || !target.branch) throw this.refuse(w, 'merge', `${target.problem ?? 'The main checkout is not on a branch.'} Nothing was merged.`);
    const committed = await this.commitPending(w, `ERZA session: ${title}`, false);
    const ahead = await this.git(w.repo, ['rev-list', '--count', `HEAD..${w.branch}`]);
    if (ok(ahead) && ahead.stdout.trim() === '0') throw this.refuse(w, 'merge', `${w.branch} holds nothing that ${target.branch} lacks. Keep or discard the copy instead.`);

    const ff = await this.git(w.repo, ['merge-base', '--is-ancestor', 'HEAD', w.branch]);
    let how: string;
    if (ok(ff)) {
      const merged = await this.git(w.repo, ['merge', '--ff-only', w.branch]);
      if (!ok(merged)) throw this.refuse(w, 'merge', `git could not fast-forward ${target.branch}: ${said(merged)}. The main checkout was left as it was.`);
      how = 'fast-forward';
    } else if (ff.exitCode === 1) {
      const check = await this.git(w.repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', w.branch]);
      if (check.exitCode === 1) {
        const conflicts = check.stdout.split(/\r?\n/).slice(1).filter(Boolean);
        throw this.refuse(w, 'merge', `Merging into ${target.branch} would conflict in ${conflicts.slice(0, this.config.evidenceShown).join(', ')}${conflicts.length > this.config.evidenceShown ? ` and ${conflicts.length - this.config.evidenceShown} more` : ''}. Nothing was merged; resolve it with git yourself.`);
      }
      if (!ok(check)) throw this.refuse(w, 'merge', `git could not check the merge without touching the checkout (${said(check)}); git 2.38 or later is needed. Nothing was merged.`);
      const merged = await this.git(w.repo, ['merge', '--no-ff', '--no-edit', '-m', `Merge ERZA session: ${title}`, w.branch]);
      if (!ok(merged)) throw this.refuse(w, 'merge', `git merge stopped: ${said(merged)}. The main checkout may be mid-merge: run "git merge --abort" there to undo it, or finish it with git commit.`, 500);
      how = 'merge commit';
    } else throw this.refuse(w, 'merge', `git could not compare the branches: ${said(ff)}. Nothing was merged.`, 500);

    const removed = ok(await this.git(w.repo, ['worktree', 'remove', w.path]));
    const deleted = removed && ok(await this.git(w.repo, ['branch', '-d', w.branch]));
    const message = `Merged ${w.branch} into ${target.branch} (${how})${committed ? ', after committing the uncommitted changes in the copy' : ''}.${removed ? '' : ' The copy could not be removed; it is listed under orphaned copies.'}${removed && !deleted ? ` The branch ${w.branch} was kept.` : ''}`;
    return this.finish(w, 'merged', message, how);
  }

  // A workflow item's copy whose branch is already inside the run's branch: the folder goes, the branch stays for undo and review.
  // git refuses to remove a folder with changes, so anything not committed keeps the copy.
  async releaseMerged(runId: string, into: string): Promise<number> {
    let released = 0;
    for (const w of this.records.all().filter((c) => c.runId === runId && c.state === 'active')) {
      if (!ok(await this.git(w.repo, ['merge-base', '--is-ancestor', `refs/heads/${w.branch}`, `refs/heads/${into}`]))) continue;
      if (fs.existsSync(w.path) && !ok(await this.git(w.repo, ['worktree', 'remove', w.path]))) continue;
      this.finish(w, 'merged', `${w.branch} is merged into ${into}; the copy was removed and the branch kept.`, 'removed', 'app');
      released++;
    }
    return released;
  }

  async keep(sessionId: string, title: string): Promise<{ worktree: IsolatedWorktree; message: string }> {
    const w = this.requireActive(sessionId);
    const committed = await this.commitPending(w, `ERZA session: ${title}`, false);
    const removed = await this.git(w.repo, ['worktree', 'remove', w.path]);
    if (!ok(removed)) throw this.refuse(w, 'keep', `git could not remove the copy: ${said(removed)}. The branch and the copy were left as they are.`);
    return this.finish(w, 'kept', `The branch ${w.branch} is kept${committed ? ' with the uncommitted changes committed on it' : ''}; the copy was removed.`, 'kept');
  }

  // Deleting a branch that was never merged needs git's -D; the person confirmed exactly that.
  async discard(sessionId: string, actor: 'person' | 'app' = 'person'): Promise<{ worktree: IsolatedWorktree; message: string }> {
    const w = this.requireActive(sessionId);
    await this.commitPending(w, 'ERZA: discarded session changes', true);
    const removed = await this.git(w.repo, ['worktree', 'remove', w.path]);
    if (!ok(removed)) throw this.refuse(w, 'discard', `git could not remove the copy: ${said(removed)}. Nothing was deleted.`);
    const deleted = await this.git(w.repo, ['branch', '-D', w.branch]);
    return this.finish(w, 'discarded', ok(deleted) ? `The copy and the branch ${w.branch} were deleted.` : `The copy was removed, but the branch ${w.branch} could not be deleted: ${said(deleted)}`, ok(deleted) ? 'discarded' : 'branch left', actor);
  }

  // Copies ERZA made that nothing will clean up: their session or project is gone, their folder is missing, or git
  // lists a worktree in ERZA's folder that no record knows. Listed only; removing one is the person's choice.
  async orphans(projects: KnownProject[], sessionKnown: (id: string) => boolean): Promise<OrphanWorktree[]> {
    const out: OrphanWorktree[] = [];
    const seen = new Set<string>();
    for (const w of this.records.all()) {
      const missing = !fs.existsSync(w.path);
      if (w.state !== 'active' && missing) continue;
      seen.add(norm(w.path));
      const reason = w.state !== 'active' ? `the copy was left after the session's changes were ${w.state}`
        : !projects.some((p) => p.id === w.projectId) ? 'its project was removed from ERZA'
        : !sessionKnown(w.sessionId) ? 'its session is no longer known'
        : missing ? 'its folder is missing' : null;
      if (reason) out.push({ path: w.path, repo: w.repo, branch: w.branch, reason, sessionId: w.sessionId });
    }
    const dirs = [this.config.isolationDir, this.config.isolationLegacyDir].map((d) => path.resolve(d));
    const lists = await Promise.all(projects.map((p) => (fs.existsSync(p.path) ? this.git(p.path, ['worktree', 'list', '--porcelain']) : null)));
    for (const list of lists) {
      if (!list || !ok(list)) continue;
      const blocks = list.stdout.split(/\r?\n\r?\n/).map((b) => b.split(/\r?\n/));
      const repo = blocks[0]?.[0]?.startsWith('worktree ') ? path.resolve(blocks[0][0].slice(9)) : null;
      if (!repo) continue;
      for (const b of blocks.slice(1)) {
        const where = b.find((l) => l.startsWith('worktree '))?.slice(9);
        if (!where || !dirs.some((dir) => isWithin(dir, path.resolve(where))) || seen.has(norm(where))) continue;
        seen.add(norm(where));
        out.push({ path: path.resolve(where), repo, branch: b.find((l) => l.startsWith('branch '))?.slice(7).replace(/^refs\/heads\//, '') ?? null, reason: 'git lists it in ERZA\'s folder, but no session record knows it', sessionId: null });
      }
    }
    return out;
  }

  async removeOrphan(where: unknown, projects: KnownProject[], sessionKnown: (id: string) => boolean): Promise<string> {
    if (typeof where !== 'string') throw new HttpError('path must be the folder of an orphaned copy.');
    const orphan = (await this.orphans(projects, sessionKnown)).find((o) => norm(o.path) === norm(where));
    if (!orphan) throw new HttpError('That folder is not an orphaned copy ERZA made.', 404);
    const gone = !fs.existsSync(orphan.path);
    const result = await this.git(orphan.repo, gone ? ['worktree', 'prune'] : ['worktree', 'remove', orphan.path]);
    if (!ok(result)) throw new HttpError(`git refused to remove the copy: ${said(result)}. It may hold changes; look at it and remove it with git yourself.`, 409);
    const w = orphan.sessionId ? this.records.get(orphan.sessionId) : undefined;
    if (w) this.records.put({ ...w, state: w.state === 'active' ? 'kept' : w.state, endedAt: w.endedAt ?? new Date().toISOString(), note: 'The copy was removed from the orphaned copies; the branch was kept.' });
    this.note('person', 'orphaned copy removed', w?.projectId, orphan.sessionId ?? undefined, `${orphan.path}${orphan.branch ? `, branch ${orphan.branch} kept` : ''}`, 'removed');
    return orphan.branch ? `The copy was removed; the branch ${orphan.branch} was kept.` : 'The copy was removed.';
  }

  private async target(repo: string): Promise<IsolationReview['target']> {
    const [current, status] = await Promise.all([this.git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']), this.git(repo, ['status', '--porcelain', '--untracked-files=no'])]);
    const branch = ok(current) && current.stdout.trim() !== 'HEAD' ? current.stdout.trim() : null;
    if (!ok(current) || !ok(status)) return { branch, problem: `The main checkout could not be read: ${said(ok(current) ? status : current)}.` };
    if (!branch) return { branch, problem: 'The main checkout is not on a branch.' };
    if (status.stdout.trim()) return { branch, problem: `The main checkout has uncommitted changes on ${branch}; commit or stash them first.` };
    return { branch, problem: null };
  }

  // A throwaway commit before a discard skips hooks and signing: it is deleted with its branch at once.
  private async commitPending(w: IsolatedWorktree, message: string, throwaway: boolean): Promise<boolean> {
    const git = worktreeGit(this.config, w);
    const status = await git(w.path, ['status', '--porcelain']);
    if (!ok(status)) throw new HttpError(`The copy could not be read: ${said(status)}`, 500);
    if (!status.stdout.trim()) return false;
    const added = await git(w.path, ['add', '-A']);
    if (!ok(added)) throw new HttpError(`The changes in the copy could not be staged: ${said(added)}. Nothing was changed.`, 409);
    const commit = await git(w.path, throwaway ? ['-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', message] : ['commit', '-m', message]);
    if (!ok(commit)) throw new HttpError(`The changes in the copy could not be committed on ${w.branch}: ${said(commit)}. Nothing else was changed.`, 409);
    return true;
  }

  private requireActive(sessionId: string): IsolatedWorktree {
    const w = this.records.get(sessionId);
    if (!w) throw new HttpError('This session did not run in a separate copy.', 404);
    if (w.state !== 'active') throw new HttpError(`The changes of this session were already ${w.state}.`, 409);
    if (!fs.existsSync(w.path)) throw new HttpError('The folder of the copy is missing. It is listed under orphaned copies on the Projects page.', 409);
    return w;
  }

  private refuse(w: IsolatedWorktree, action: string, message: string, status = 409): HttpError {
    this.note('person', `${action} refused`, w.projectId, w.sessionId, message, 'refused');
    return new HttpError(message, status);
  }

  private finish(w: IsolatedWorktree, state: IsolatedWorktree['state'], message: string, outcome: string, actor: 'person' | 'app' = 'person'): { worktree: IsolatedWorktree; message: string } {
    const worktree = { ...w, state, endedAt: new Date().toISOString(), note: message };
    this.records.put(worktree);
    this.note(actor, `changes ${state}`, w.projectId, w.sessionId, message, outcome);
    return { worktree, message };
  }

  private note(actor: 'person' | 'app', action: string, projectId: string | undefined, sessionId: string | undefined, detail: string, outcome: string): void {
    this.audit({ actor, area: 'isolation', action, detail, outcome, ...(projectId ? { projectId } : {}), ...(sessionId ? { sessionId } : {}) });
  }
}
