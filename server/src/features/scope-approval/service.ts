import fs from 'node:fs';
import path from 'node:path';
import type { BoardActor, BoardCard, KitTaskView } from '../../../../contracts/board.ts';
import type { ScopeApproved, ScopeRequest } from '../../../../contracts/scope-approval.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { resolveInside } from '../../shared/paths.ts';
import type { ProcessResult } from '../../shared/process.ts';
import type { Store } from '../../shared/store.ts';
import { isCardBranch, type KitSource, type WorkExchangePort } from '../board/index.ts';
import type { Git } from '../isolation/index.ts';
import { checkScopePaths, isLinkOrShared } from './check-paths.ts';
import { findScopeRequest, type Found } from './find-report.ts';
import { widenWrites, writesDiff } from './writes-diff.ts';

const PERSON: BoardActor = { kind: 'person' };
const DECLINES = 'scope-declines.json';
const SEEN_MAX = 200;
const DECISIONS_HEADER = '# Scope approvals\n\nOne line per task whose allowed writes the owner widened after an agent asked. Reopen a line when its reason no longer holds.\n\n';

export interface ScopePorts {
  config: Config;
  store: Store;
  git: Git;
  kit: (cwd: string, args: string[], timeoutMs: number) => Promise<ProcessResult>;
  project: (id: string) => { path: string; name: string };
  projects: () => { id: string; name: string }[];
  board: Pick<WorkExchangePort, 'list' | 'get' | 'settle' | 'comment'>;
  task: KitSource['find'];
  sessionBranches: (sessionIds: string[]) => string[];
  audit: Audit;
}

const ran = (r: ProcessResult) => r.outcome === 'exited' && r.exitCode === 0;
const said = (r: ProcessResult) => (r.stderr || r.stdout || r.error || r.outcome).trim().split(/\r?\n/).slice(-6).join(' ');

export class ScopeApprovals {
  private readonly p: ScopePorts;
  private readonly seen = new Map<string, Found | null>();
  private lock: Promise<unknown> = Promise.resolve();

  constructor(ports: ScopePorts) { this.p = ports; }

  private declined(): Record<string, string> {
    try { return this.p.store.readJson<Record<string, string>>(DECLINES, {}); } catch { return {}; }
  }

  private async found(projectId: string, card: BoardCard, task: KitTaskView): Promise<Found | null> {
    const key = `${card.id}:${card.version}`;
    if (this.seen.has(key)) return this.seen.get(key)!;
    const root = this.p.project(projectId).path;
    const result = await findScopeRequest(this.p.config, { git: this.p.git, root, sessionBranches: this.p.sessionBranches }, card, task);
    if (this.seen.size >= SEEN_MAX) this.seen.clear();
    this.seen.set(key, result);
    return result;
  }

  private async readiness(root: string): Promise<{ branch: string | null; blocker: string | null }> {
    const head = await this.p.git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const branch = ran(head) ? head.stdout.trim() : '';
    if (!branch || branch === 'HEAD') return { branch: null, blocker: 'The project folder is not on a branch, so there is nowhere to record the approval.' };
    if (isCardBranch(this.p.config, branch)) return { branch, blocker: `The project folder is on the card branch ${branch}; switch it to your base branch first.` };
    const status = await this.p.git(root, ['status', '--porcelain']);
    if (!ran(status)) return { branch, blocker: `git could not read the project folder: ${said(status)}` };
    return { branch, blocker: status.stdout.trim() ? 'The project folder has uncommitted changes. Commit or stash them, then approve.' : null };
  }

  async request(projectId: string, card: BoardCard): Promise<ScopeRequest | null> {
    if (card.status !== 'blocked' || !card.links.task) return null;
    const task = this.p.task(projectId, card.links.task);
    if (!task) return null;
    const found = await this.found(projectId, card, task);
    if (!found || this.declined()[card.id] === found.fingerprint) return null;
    const { config } = this.p;
    const root = this.p.project(projectId).path;
    const paths = checkScopePaths(root, found.candidates, task.writes, config, config.fileLimitChars);
    const add = paths.filter((x) => x.ok).map((x) => x.path);
    const { branch, blocker } = await this.readiness(root);
    return {
      projectId, cardId: card.id, ref: task.ref, taskTitle: task.title, since: card.updatedAt, reason: found.reason, branch: found.branch, fingerprint: found.fingerprint,
      paths, writesBefore: task.writes, diff: add.length ? writesDiff(path.posix.dirname(task.contract), task.writes, add) : '', baseBranch: branch,
      blocker: blocker ?? (add.length ? null : 'None of the paths in the request can be added.'),
    };
  }

  async all(): Promise<ScopeRequest[]> {
    const out: ScopeRequest[] = [];
    for (const project of this.p.projects()) {
      for (const card of await this.p.board.list(project.id)) {
        const r = card.status === 'blocked' ? await this.request(project.id, card).catch(() => null) : null;
        if (r) out.push(r);
      }
    }
    return out;
  }

  private once<T>(run: () => Promise<T>): Promise<T> {
    const next = this.lock.then(run);
    this.lock = next.catch(() => undefined);
    return next;
  }

  private async open(projectId: string, cardId: string): Promise<{ request: ScopeRequest; task: KitTaskView }> {
    const card = await this.p.board.get(projectId, cardId);
    if (!card) throw new HttpError('No such card in this project.', 404);
    const request = await this.request(projectId, card);
    const task = card.links.task ? this.p.task(projectId, card.links.task) : null;
    if (!request || !task) throw new HttpError('This card has no open scope request.', 409);
    return { request, task };
  }

  approve(projectId: string, cardId: string, chosen: string[] | undefined, via = ''): Promise<ScopeApproved> {
    return this.once(async () => {
      const { request, task } = await this.open(projectId, cardId);
      const known = new Map(request.paths.map((x) => [x.path, x]));
      const add = [...new Set(chosen ?? request.paths.filter((x) => x.ok).map((x) => x.path))];
      if (!add.length) throw new HttpError('Pick at least one path to allow.');
      for (const a of add) {
        const c = known.get(a);
        if (!c) throw new HttpError(`${a} is not in the agent's request, so it cannot be approved.`);
        if (!c.ok) throw new HttpError(`${a} cannot be added: ${c.why}.`);
      }
      if (request.blocker) throw new HttpError(request.blocker, 409);
      const out = await this.record(projectId, request, task, add, via);
      const text = `Scope request approved: ${out.paths.join(', ')} added to ${request.ref}'s writes (commit ${out.commit} on ${out.branch}). Back in To do.`;
      try {
        await this.p.board.settle(projectId, cardId, 'todo', null);
        await this.p.board.comment(projectId, cardId, text, PERSON);
      } catch (e) {
        this.p.audit({ actor: 'person', area: 'board', action: 'scope request card not moved', projectId, detail: `${request.ref}: ${(e as Error).message}`, outcome: 'failed' });
        throw new HttpError(`The change is committed (${out.commit}) but the card could not be moved: ${(e as Error).message}`, 500);
      }
      return out;
    });
  }

  private async record(projectId: string, request: ScopeRequest, task: KitTaskView, add: string[], via: string): Promise<ScopeApproved> {
    const { config, git } = this.p;
    const root = this.p.project(projectId).path;
    const contractRel = `${path.posix.dirname(task.contract)}/contract.json`;
    const decisionsRel = config.scopeDecisionsFile;
    const refuse = (what: string): never => {
      this.p.audit({ actor: 'person', area: 'board', action: 'scope approval refused', projectId, detail: `${request.ref}: ${what}`.slice(0, config.auditDetailChars), outcome: 'refused' });
      throw new HttpError(what, 409);
    };
    const contractFile = resolveInside(root, contractRel);
    const decisionsFile = resolveInside(root, decisionsRel);
    if (!fs.existsSync(contractFile) || isLinkOrShared(contractFile)) refuse('The task has no plain contract.json, so there is nothing to widen here; edit its allowed writes in the task editor.');
    if (isLinkOrShared(decisionsFile)) refuse(`${decisionsRel} is a link or shared file, so ERZA will not write through it.`);
    const old = fs.readFileSync(contractFile, 'utf8');
    let next: string;
    try { next = widenWrites(old, add).text; } catch (e) { return refuse((e as Error).message); }
    const existed = fs.existsSync(decisionsFile);
    const first = request.reason.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 200) ?? '';
    const line = `- ${new Date().toISOString().slice(0, 10)}: ${request.ref} may also write ${add.map((a) => `\`${a}\``).join(', ')}. The owner approved it in ERZA; the agent's reason: ${first}\n`;
    const undo = async () => {
      await git(root, ['reset', '-q', 'HEAD', '--', contractRel, decisionsRel]);
      fs.writeFileSync(contractFile, old);
      if (existed) await git(root, ['checkout', '--', decisionsRel]); else fs.rmSync(decisionsFile, { force: true });
    };
    try {
      fs.writeFileSync(contractFile, next);
      fs.mkdirSync(path.dirname(decisionsFile), { recursive: true });
      fs.appendFileSync(decisionsFile, (existed ? '' : DECISIONS_HEADER) + line);
      const check = await this.p.kit(root, ['tasks', 'check'], config.scopeKitTimeoutMs);
      if (!ran(check)) { await undo(); return refuse(`The kit's task check failed after the change, so nothing was kept: ${said(check)}`); }
      const staged = await git(root, ['add', '--', contractRel, decisionsRel]);
      if (!ran(staged)) { await undo(); return refuse(`git could not stage the change: ${said(staged)}`); }
      const who = (await git(root, ['config', 'user.name'])).stdout.trim() || 'the owner';
      const message = `Approve scope request for ${request.ref}: ${add.join(', ')}\n\nThe task asked to write outside its contract; the owner approved it in ERZA${via}.\nCheck: workflow tasks check passed.\nApproved-by: ${who} (via ERZA)`;
      const committed = await git(root, ['commit', '-m', message]);
      if (!ran(committed)) { await undo(); return refuse(`git refused the commit: ${said(committed)}`); }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      await undo().catch(() => undefined);
      return refuse(`The change could not be written, so nothing was kept: ${(e as Error).message}`);
    }
    const commit = (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
    this.p.audit({ actor: 'person', area: 'board', action: 'scope request approved', projectId, detail: `${request.ref}: ${add.join(', ')} in ${commit} on ${request.baseBranch}${via}`.slice(0, config.auditDetailChars), outcome: 'approved' });
    return { commit, branch: request.baseBranch ?? '', paths: add, ref: request.ref };
  }

  decline(projectId: string, cardId: string, reason: string): Promise<void> {
    return this.once(async () => {
      const { request } = await this.open(projectId, cardId);
      const why = reason.trim().slice(0, this.p.config.boardCommentChars) || 'No reason given.';
      this.p.store.writeJson(DECLINES, { ...this.declined(), [cardId]: request.fingerprint });
      await this.p.board.comment(projectId, cardId, `Scope request declined: ${why} The card stays blocked.`, PERSON);
      this.p.audit({ actor: 'person', area: 'board', action: 'scope request declined', projectId, detail: `${request.ref}: ${why}`.slice(0, this.p.config.auditDetailChars), outcome: 'declined' });
    });
  }
}
