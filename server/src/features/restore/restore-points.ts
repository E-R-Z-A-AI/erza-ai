import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RestoreActionResponse, RestoreChangesResponse, RestorePoint, RestorePointsResponse, RestoreRequest } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isWithin, resolveInside } from '../../shared/paths.ts';
import type { SessionActivity } from '../artifacts/index.ts';
import type { WorkingDiff } from '../evidence/index.ts';
import { attribute } from './attribution.ts';
import { capture, projectKey, treeWith } from './capture.ts';
import { changedPaths, fileChanges, oneFileChange, workingDiff, type OneFileChange } from './changes.ts';
import { ok, said, storeFile, storeGit, type StoreGit } from './git.ts';
import { onDisk, putBack } from './going-back.ts';
import { RestoreRecords, type StoredPoint } from './records.ts';

export interface KnownProject { id: string; path: string }
export interface TurnPoint { id: string; at: string; changes: Map<string, 'added' | 'changed' | 'deleted'> | null }
export interface TurnStart { id: string; title: string; turn: number; root: string }
export interface RestoreDeps {
  config: Config;
  audit: Audit;
  // Supplied by the composition root, so this feature does not reach into sessions.
  activity: (projectId: string) => SessionActivity[];
  busy: (projectId: string) => boolean;
}

const ref = (projectId: string, id: string) => `refs/erza/${projectKey(projectId)}/${id}`;
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const view = (p: StoredPoint, changedSince: number | null): RestorePoint => ({ id: p.id, at: p.at, kind: p.kind, turns: p.turns, changedSince });
// What the person was shown, so going back acts on those files and no others.
const shownOf = (changes: { path: string; kind: string }[]) => createHash('sha256').update(changes.map((c) => `${c.kind}\0${c.path}`).join('\0')).digest('hex');

function dirBytes(dir: string): number {
  let bytes = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) bytes += fs.statSync(path.join(e.parentPath, e.name)).size; } catch { /* not made yet */ }
  return bytes;
}

// Copies of a project folder in one git object store in ERZA's data folder, one ref per point. Every store operation
// runs one at a time, so a capture, a go-back and a gc never meet.
export class RestorePoints {
  private readonly deps: RestoreDeps;
  private readonly records: RestoreRecords;
  private readonly git: StoreGit;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: RestoreDeps) {
    this.deps = deps;
    this.records = new RestoreRecords(storeFile(deps.config));
    this.git = storeGit(deps.config);
  }

  // Once at the start of each turn. A session in a separate copy is left out: Review changes already undoes it whole.
  // Every point still kept, every project, oldest first; older ones are pruned.
  kept(): { id: string; projectId: string; at: string; kind: string }[] { return this.records.all().map(({ id, projectId, at, kind }) => ({ id, projectId, at, kind })); }

  async take(project: KnownProject, session: TurnStart): Promise<void> {
    if (!isWithin(path.resolve(project.path), path.resolve(session.root))) return;
    await this.serial(async () => {
      const got = await capture(this.deps.config, project.id, project.path);
      if ('skipped' in got) { this.records.skip(project.id, { at: new Date().toISOString(), sessionId: session.id, turn: session.turn, reason: got.skipped }); return; }
      const turn = { sessionId: session.id, title: session.title, turn: session.turn };
      const last = this.records.of(project.id).at(-1);
      if (last?.tree === got.tree) this.records.update({ ...last, turns: [...last.turns, turn] });
      else await this.commit(project.id, got.tree, 'turn', [turn]);
      // Queued behind this capture rather than awaited, so a gc never holds up the turn starting.
      void this.serial(() => this.housekeep(project.id)).catch(() => {});
    });
  }

  async list(project: KnownProject): Promise<RestorePointsResponse> {
    return this.serial(async () => {
      const points = this.records.of(project.id);
      const skipped = this.records.skipped(project.id);
      if (!points.length) return { points: [], skipped };
      const now = await capture(this.deps.config, project.id, project.path);
      const out: RestorePoint[] = [];
      for (const p of points.toReversed()) out.push(view(p, 'skipped' in now ? null : await changedPaths(now.git, p.id, now.tree).then((c) => c.length, () => null)));
      return { points: out, skipped };
    });
  }

  async changes(project: KnownProject, pointId: string): Promise<RestoreChangesResponse> {
    return this.serial(async () => {
      const point = this.point(project.id, pointId);
      const now = await this.present(project);
      const { changes, truncated } = await fileChanges(now.git, this.deps.config, point.id, now.tree);
      return { point: view(point, changes.length), changes: attribute(project.path, point.at, changes, this.deps.activity(project.id), this.deps.config), truncated, shown: shownOf(changes) };
    });
  }

  async restore(project: KnownProject, pointId: string, body: Partial<RestoreRequest>): Promise<RestoreActionResponse> {
    if (body.include !== 'agent' && body.include !== 'all') throw new HttpError("include must be 'agent' or 'all'.");
    if (body.confirm !== true || typeof body.count !== 'number' || typeof body.shown !== 'string') throw new HttpError('Going back changes files in the project; confirm it with the count of files and the list you were shown first.');
    if (body.path !== undefined && typeof body.path !== 'string') throw new HttpError('path must be a file inside the project.');
    if (body.path !== undefined) resolveInside(project.path, body.path);
    if (this.deps.busy(project.id)) throw this.refuse(project.id, 'A session is running in this project. Go back once it has finished, so nothing writes while files are put back.');
    return this.serial(async () => {
      const point = this.point(project.id, pointId);
      const now = await this.present(project);
      const all = await changedPaths(now.git, point.id, now.tree);
      const scope = body.path === undefined ? all : all.filter((c) => c.path === body.path);
      if (body.path !== undefined && !scope.length) throw new HttpError('That file is the same as in the restore point; there is nothing to put back.', 404);
      // One file is confirmed against its own change, or against the whole list it was picked from.
      if (shownOf(scope) !== body.shown && shownOf(all) !== body.shown) throw this.refuse(project.id, 'The folder changed since you looked: the files that would change are not the ones you were shown. Look again before going back.');
      const attributed = attribute(project.path, point.at, scope.map((c) => ({ ...c, added: null, removed: null, diff: null, truncated: false })), this.deps.activity(project.id), this.deps.config);
      const chosen = body.include === 'all' ? attributed : attributed.filter((c) => c.by);
      const kept = attributed.filter((c) => !chosen.includes(c)).map((c) => c.path);
      if (chosen.length !== body.count) throw this.refuse(project.id, `The folder changed since you looked: ${files(chosen.length)} would change now, not ${body.count}. Look again before going back.`);
      if (!chosen.length) return { message: kept.length ? `Nothing was changed: all ${files(kept.length)} are yours and were kept.` : 'Nothing was changed: the folder already matches the restore point.', restored: 0, kept, undo: null };

      // A file listed deleted yet on disk is one an ignore rule hides now; the undo point holds it all the same.
      const hidden = chosen.filter((c) => c.kind === 'deleted' && onDisk(project.path, c.path) === 'file').map((c) => c.path);
      const tree = hidden.length ? await treeWith(this.deps.config, project.id, project.path, hidden) : now.tree;
      if (!tree) throw new HttpError('The present state could not be saved as a restore point, so nothing was put back.', 500);
      const last = this.records.of(project.id).at(-1);
      const undo = last?.tree === tree ? last : await this.commit(project.id, tree, 'before-restore', []);
      const done = await putBack(now.git, project.path, point.id, chosen, storeFile(this.deps.config, 'tmp', `${projectKey(project.id)}.paths`));
      const removed = chosen.filter((c) => c.kind === 'added' && done.done.includes(c.path)).length;
      this.deps.audit({
        actor: 'person', area: 'restore', action: done.failed.length ? 'went back in part' : 'went back', projectId: project.id,
        detail: `restore point ${point.id.slice(0, 12)}: ${done.done.length} of ${files(chosen.length)} put back (${removed} removed)${kept.length ? `, ${kept.length} of the person's kept` : ''}${done.failed.length ? `, ${done.failed.length} failed` : ''}; undo with ${undo.id.slice(0, 12)}`,
        outcome: done.failed.length ? 'partial' : 'restored',
      });
      await this.housekeep(project.id);
      const message = `${files(done.done.length)} put back as they were at the restore point${kept.length ? `; ${files(kept.length)} of yours kept as they are` : ''}. The state before this was saved as a restore point, so this can be undone.`;
      if (done.failed.length) throw new HttpError(`${message} But ${files(done.failed.length)} could not be put back: ${done.failed.slice(0, this.deps.config.evidenceShown).join(', ')}.${done.problem ? ` ${done.problem}` : ''}`, 500);
      return { message, restored: done.done.length, kept, undo: undo.id };
    });
  }

  // For the evidence of a session in a folder without git: its files against the point its first turn stood before.
  async sessionDiff(project: KnownProject, sessionId: string, paths: string[]): Promise<WorkingDiff | null> {
    const point = this.records.of(project.id).find((p) => p.turns.some((t) => t.sessionId === sessionId));
    if (!point) return null;
    return this.serial(async () => {
      const now = await capture(this.deps.config, project.id, project.path);
      return 'skipped' in now ? null : workingDiff(now.git, this.deps.config, point.id, now.tree, paths);
    });
  }

  // The point each turn stood before, and the paths that differ between it and the folder now, from one reading of the folder.
  async turnChanges(project: KnownProject, turns: { sessionId: string; turn: number }[]): Promise<{ points: Map<string, TurnPoint>; skipped: string | null }> {
    const all = this.records.of(project.id);
    const wanted = new Map<string, StoredPoint>();
    for (const t of turns) {
      const point = all.find((p) => p.turns.some((x) => x.sessionId === t.sessionId && x.turn === t.turn));
      if (point) wanted.set(`${t.sessionId}:${t.turn}`, point);
    }
    if (!wanted.size) return { points: new Map(), skipped: this.records.skipped(project.id)?.reason ?? null };
    return this.serial(async () => {
      const now = await capture(this.deps.config, project.id, project.path);
      const read = new Map<string, TurnPoint['changes']>();
      for (const p of new Set(wanted.values())) read.set(p.id, 'skipped' in now ? null : new Map((await changedPaths(now.git, p.id, now.tree)).map((c) => [c.path, c.kind])));
      return { points: new Map([...wanted].map(([key, p]) => [key, { id: p.id, at: p.at, changes: read.get(p.id)! }])), skipped: 'skipped' in now ? now.skipped : null };
    });
  }

  async fileChange(project: KnownProject, pointId: string, file: string, context: number): Promise<{ at: string; shown: string | null } & OneFileChange> {
    resolveInside(project.path, file);
    return this.serial(async () => {
      const point = this.point(project.id, pointId);
      const now = await this.present(project);
      const change = await oneFileChange(now.git, this.deps.config, point.id, now.tree, file, context);
      return { at: point.at, shown: change.kind ? shownOf([{ path: file, kind: change.kind }]) : null, ...change };
    });
  }

  async forgetProject(projectId: string): Promise<void> {
    await this.serial(async () => {
      await this.drop(this.records.of(projectId));
      this.records.forget(projectId);
      const key = projectKey(projectId);
      for (const f of [storeFile(this.deps.config, 'index', key), storeFile(this.deps.config, 'exclude', key), storeFile(this.deps.config, 'exclude', `${key}.base`)]) fs.rmSync(f, { force: true });
    });
  }

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  private point(projectId: string, id: string): StoredPoint {
    const point = /^[0-9a-f]{40,64}$/.test(id) ? this.records.get(projectId, id) : undefined;
    if (!point) throw new HttpError('No such restore point for this project; it may have been pruned.', 404);
    return point;
  }

  private async present(project: KnownProject): Promise<{ tree: string; git: StoreGit }> {
    const now = await capture(this.deps.config, project.id, project.path);
    if ('skipped' in now) throw new HttpError(`The folder could not be compared now: ${now.skipped}`, 409);
    return now;
  }

  private async commit(projectId: string, tree: string, kind: StoredPoint['kind'], turns: StoredPoint['turns']): Promise<StoredPoint> {
    const at = new Date().toISOString();
    const made = await this.git(['commit-tree', tree, '-m', `ERZA restore point (${kind}) ${at}`]);
    const id = made.stdout.trim();
    const kept = ok(made) ? await this.git(['update-ref', ref(projectId, id), id]) : made;
    if (!ok(kept)) throw new HttpError(`The restore point could not be saved: ${said(kept)}`, 500);
    const point: StoredPoint = { id, projectId, at, kind, turns, tree };
    this.records.add(point);
    return point;
  }

  private async drop(points: StoredPoint[]): Promise<void> {
    for (const p of points) await this.git(['update-ref', '-d', ref(p.projectId, p.id)]);
    this.records.drop(points);
  }

  // Oldest first: past the count for this project, then past the store's size, never a project's newest point. Over the
  // size a gc runs first, and a point goes only after one succeeded, so a failing gc never empties the store.
  private async housekeep(projectId: string): Promise<void> {
    const { config } = this.deps;
    const mine = this.records.of(projectId);
    await this.drop(mine.slice(0, Math.max(0, mine.length - config.restoreKeep)));
    const objects = storeFile(config, 'objects.git');
    let collect = this.records.sinceGc >= config.restoreGcEvery;
    while (dirBytes(objects) > config.restoreStoreBytes) {
      collect = false;
      if (!(await this.gc()) || dirBytes(objects) <= config.restoreStoreBytes) break;
      const newest = new Set(new Map(this.records.all().map((p) => [p.projectId, p])).values());
      const oldest = this.records.all().filter((p) => !newest.has(p)).sort((a, b) => a.at.localeCompare(b.at))[0];
      if (!oldest) break;
      await this.drop([oldest]);
    }
    if (collect) await this.gc();
  }

  private async gc(): Promise<boolean> {
    const done = ok(await this.git(['gc', '--quiet', '--prune=now']));
    if (done) this.records.collected();
    return done;
  }

  private refuse(projectId: string, message: string): HttpError {
    this.deps.audit({ actor: 'person', area: 'restore', action: 'going back refused', projectId, detail: message, outcome: 'refused' });
    return new HttpError(message, 409);
  }
}
