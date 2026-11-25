import fs from 'node:fs';
import path from 'node:path';
import type { Artifact, ArtifactOrigin, ArtifactOriginKind, ArtifactsResponse, Facet } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { folderWatch } from '../../shared/folder-watch.ts';
import { caseInsensitiveFs, resolveInside } from '../../shared/paths.ts';
import { countPerf } from '../../shared/perf-counters.ts';

// turns, when known: the stretches the session was actually running; from..to also spans the idle time between them.
export interface SessionWindow { id: string; title: string; from: string; to: string; turns?: { from: string; to: string }[] }
// A session and the files its file tools reported writing (absolute paths, with the time from call to result).
export interface SessionActivity extends SessionWindow { writes: { path: string; from: string; to: string; tool: string }[] }
export interface FileEntry { path: string; bytes: number; modifiedAt: string; type: string }
// generation: the folder watch's count when the walk began; dirs: every folder entered, with its modified time.
interface Walk { generation: number | null; skip: Set<string>; files: FileEntry[]; dirs: [string, number][]; scanned: number; truncated: boolean; queue: { dir: string; rel: string; depth: number }[] }
interface Scan { files: FileEntry[]; scanned: number; truncated: boolean; at: number; checkedAt: number; generation: number | null; dirs: [string, number][] }

const TEXT_TYPES = new Set(['md', 'markdown', 'txt', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'xml', 'html', 'css', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'ps1', 'sh', 'sql', 'cs', 'go', 'rs', 'java', 'rb', 'php', 'log', 'ini', 'svg', 'csproj']);
// Never listed and never opened: files whose whole purpose is to hold a credential.
const SENSITIVE = /^\.env(\..*)?$|\.(pem|key|pfx|p12|kdbx)$|^id_(rsa|ed25519|ecdsa)|^(credentials|secrets?)(\.|$)|^[._](npmrc|netrc|pypirc|git-credentials|pgpass)$/i;

export const isSensitive = (relative: string): boolean => relative.split(/[\\/]/).some((part) => SENSITIVE.test(part));
// A short (8.3) name or a link can hide a credential file's real name; the real path inside the real root is judged too.
export function isSensitiveOnDisk(root: string, relative: string): boolean {
  if (isSensitive(relative)) return true;
  try { return isSensitive(path.relative(fs.realpathSync.native(root), fs.realpathSync.native(path.join(root, relative))).split(path.sep).join('/')); } catch { return false; }
}
export const isPreviewable = (relative: string): boolean => TEXT_TYPES.has(typeOf(relative)) && !isSensitive(relative);
function typeOf(relative: string): string {
  const ext = path.extname(relative).slice(1).toLowerCase();
  return ext || 'file';
}

// One file by path, for files the walk leaves out (skipped folders, credential files); never opened, only looked at.
export function entryOf(root: string, relative: string): FileEntry | null {
  try {
    const stat = fs.statSync(resolveInside(root, relative));
    return stat.isFile() ? { path: relative, bytes: stat.size, modifiedAt: stat.mtime.toISOString(), type: typeOf(relative) } : null;
  } catch { return null; }
}

export const SORTS = ['recent', 'name', 'size'] as const;
export type ArtifactSort = typeof SORTS[number];
const BY: Record<ArtifactSort, ((a: FileEntry, b: FileEntry) => number) | null> = {
  recent: null,
  name: (a, b) => a.path.localeCompare(b.path),
  size: (a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path),
};

// What is in a project folder right now, newest first. Files stay where they are: this is an index, not a copy.
export class ArtifactIndex {
  private readonly config: Config;
  private readonly cache = new Map<string, Scan>();
  private readonly walking = new Map<string, Promise<Scan>>();

  constructor(config: Config) { this.config = config; }

  list(root: string, sessions: SessionActivity[], query: { q?: string; type?: string; origin?: string; sort?: ArtifactSort; limit?: number; fresh?: boolean } = {}): ArtifactsResponse {
    const scan = this.scan(root, query.fresh);
    const terms = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const origin = originResolver(root, sessions, this.config.provenanceToleranceMs, this.config.artifactRecentMs);
    const matched = scan.files.filter((f) => (!query.type || f.type === query.type) && terms.every((t) => f.path.toLowerCase().includes(t)));
    const order = BY[query.sort ?? 'recent'];
    if (order) matched.sort(order);
    const counts = new Map<string, number>();
    for (const f of scan.files) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
    const types: Facet[] = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    const limit = Math.min(query.limit ?? this.config.artifactListLimit, this.config.artifactListLimit);
    // Origin is worked out only for the files that can be shown: all of them when filtering by it, else one page.
    const withOrigin = (f: FileEntry): Artifact => ({ ...f, previewable: isPreviewable(f.path), origin: origin(f) });
    const shown = query.origin ? matched.map(withOrigin).filter((a) => a.origin.kind === query.origin) : matched.slice(0, limit).map(withOrigin);
    return { artifacts: shown.slice(0, limit), total: query.origin ? shown.length : matched.length, scanned: scan.scanned, truncated: scan.truncated, types };
  }

  // Every file the walk found, with the same exclusions as the listing, for features that read files rather than list them.
  files(root: string, fresh = false): { files: FileEntry[]; truncated: boolean; scanned: number } {
    const { files, truncated, scanned } = this.scan(root, fresh);
    return { files, truncated, scanned };
  }

  // The same walk with its folder reads and file looks done off the main thread, in batches, for a request that can wait
  // for it; one walk per folder at a time, shared by whoever asks meanwhile.
  async filesAsync(root: string, fresh = false): Promise<{ files: FileEntry[]; truncated: boolean; scanned: number }> {
    const cached = this.cache.get(root);
    if (!fresh && cached && this.current(root, cached)) return cached;
    const prior = this.walking.get(root);
    if (prior && !fresh) return prior;
    // A fresh walk waits for one already under way rather than taking its possibly older result.
    const walk: Promise<Scan> = (prior ? prior.catch(() => null).then(() => this.walkAsync(root)) : this.walkAsync(root))
      .finally(() => { if (this.walking.get(root) === walk) this.walking.delete(root); });
    this.walking.set(root, walk);
    return walk;
  }

  private scan(root: string, fresh = false): Scan {
    const cached = this.cache.get(root);
    if (!fresh && cached && this.current(root, cached)) return cached;
    const walk = this.startWalk(root);
    while (walk.queue.length && !walk.truncated) {
      const { dir, rel, depth } = walk.queue.shift()!;
      let entries: fs.Dirent[];
      try { walk.dirs.push([dir, fs.statSync(dir).mtimeMs]); entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const look of this.keep(walk, entries, dir, rel, depth)) {
        try { walk.files.push(this.entry(look.relative, fs.statSync(look.full))); } catch { /* gone between listing and reading */ }
      }
    }
    return this.finish(root, walk);
  }

  // A level of folders is read together, then its files are looked at together, batch by batch.
  private async walkAsync(root: string): Promise<Scan> {
    const walk = this.startWalk(root);
    const batch = this.config.artifactWalkBatch;
    while (walk.queue.length && !walk.truncated) {
      const level = walk.queue.splice(0, batch);
      const read = await Promise.all(level.map(async ({ dir }) => {
        try { return { mtime: (await fs.promises.stat(dir)).mtimeMs, entries: await fs.promises.readdir(dir, { withFileTypes: true }) }; } catch { return null; }
      }));
      const looks: { relative: string; full: string }[] = [];
      level.forEach(({ dir, rel, depth }, i) => {
        const got = read[i];
        if (!got || walk.truncated) return;
        walk.dirs.push([dir, got.mtime]);
        looks.push(...this.keep(walk, got.entries, dir, rel, depth));
      });
      for (let i = 0; i < looks.length; i += batch) {
        const stats = await Promise.all(looks.slice(i, i + batch).map((l) => fs.promises.stat(l.full).then((st) => this.entry(l.relative, st), () => null)));
        for (const f of stats) if (f) walk.files.push(f);
      }
    }
    return this.finish(root, walk);
  }

  // Breadth first, so a cut-off scan has seen every top-level file before any deep one.
  private startWalk(root: string): Walk {
    countPerf('artifact-walk');
    return { generation: folderWatch.generation(root), skip: new Set(this.config.artifactSkipDirs), files: [], dirs: [], scanned: 0, truncated: false, queue: [{ dir: root, rel: '', depth: 0 }] };
  }

  // Of one folder's entries, the folders to enter go on the queue and the files to look at are returned.
  private keep(walk: Walk, entries: fs.Dirent[], dir: string, rel: string, depth: number): { relative: string; full: string }[] {
    const looks: { relative: string; full: string }[] = [];
    for (const e of entries) {
      if (++walk.scanned > this.config.artifactScanLimit) { walk.truncated = true; break; }
      const relative = rel ? `${rel}/${e.name}` : e.name;
      // Links are not followed: a folder that points outside the project is not part of it.
      if (e.isDirectory()) {
        if (depth < this.config.artifactDepth && !walk.skip.has(e.name) && (!e.name.startsWith('.') || e.name === '.agents')) walk.queue.push({ dir: path.join(dir, e.name), rel: relative, depth: depth + 1 });
        continue;
      }
      if (e.isFile() && !isSensitive(relative)) looks.push({ relative, full: path.join(dir, e.name) });
    }
    return looks;
  }

  private entry(relative: string, stat: fs.Stats): FileEntry { return { path: relative, bytes: stat.size, modifiedAt: stat.mtime.toISOString(), type: typeOf(relative) }; }

  private finish(root: string, walk: Walk): Scan {
    walk.files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.path.localeCompare(b.path));
    const at = Date.now();
    const result = { files: walk.files, scanned: Math.min(walk.scanned, this.config.artifactScanLimit), truncated: walk.truncated, at, checkedAt: at, generation: walk.generation, dirs: walk.dirs };
    this.cache.set(root, result);
    return result;
  }

  // Unwatched, a walk is reused for artifactCacheMs as before. Watched, it holds until the watch reports a change or
  // artifactMaxAgeMs passes; at most every artifactCacheMs its folders' times are compared, which catches an added,
  // removed or renamed file the watch missed. A file changed in place and missed by the watch waits for the max age.
  private current(root: string, scan: Scan): boolean {
    const now = Date.now();
    const generation = folderWatch.generation(root);
    if (generation === null || scan.generation === null) return now - scan.at < this.config.artifactCacheMs;
    if (generation !== scan.generation || now - scan.at >= this.config.artifactMaxAgeMs) return false;
    if (now - scan.checkedAt < this.config.artifactCacheMs) return true;
    scan.checkedAt = now;
    return scan.dirs.length > 0 && scan.dirs.every(([dir, mtime]) => { try { return fs.statSync(dir).mtimeMs === mtime; } catch { return false; } });
  }
}

const keyOf = (root: string, absolute: string): string | null => {
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return caseInsensitiveFs ? relative.toLowerCase() : relative;
};

// Where a file came from, as far as the record shows. "agent" needs a file tool's own report of writing that path
// and a modification time inside that call (give or take the tolerance); timing alone only ever says "during".
interface KeyedWrite { key: string; from: number; to: number; tool: string }
// An unchanged session's activity is the same object between requests, so its writes are keyed once per root.
const keyedWrites = new WeakMap<SessionActivity, { root: string; writes: KeyedWrite[] }>();
const keyed = (root: string, s: SessionActivity): KeyedWrite[] => {
  const held = keyedWrites.get(s);
  if (held?.root === root) return held.writes;
  const writes = s.writes.flatMap((w) => { const key = keyOf(root, w.path); return key ? [{ key, from: Date.parse(w.from), to: Date.parse(w.to), tool: w.tool }] : []; });
  keyedWrites.set(s, { root, writes });
  return writes;
};

export function originResolver(root: string, sessions: SessionActivity[], toleranceMs: number, recentMs: number, now = Date.now()): (f: { path: string; modifiedAt: string }) => ArtifactOrigin {
  const latest = new Map<string, { from: number; to: number; tool: string; session: { id: string; title: string } }>();
  for (const s of sessions) {
    for (const w of keyed(root, s)) {
      const held = latest.get(w.key);
      if (!held || held.to < w.to) latest.set(w.key, { from: w.from, to: w.to, tool: w.tool, session: { id: s.id, title: s.title } });
    }
  }
  return (f) => {
    const write = latest.get(caseInsensitiveFs ? f.path.toLowerCase() : f.path);
    const at = Date.parse(f.modifiedAt);
    if (write && at >= write.from - toleranceMs && at <= write.to + toleranceMs) return { kind: 'agent', session: write.session, tool: write.tool };
    const during = sessionFor(f.modifiedAt, sessions, toleranceMs);
    if (during) return { kind: 'during-session', session: during, tool: null };
    return { kind: now - at <= recentMs ? 'recent' : 'unknown', session: null, tool: null };
  };
}

export const ORIGIN_KINDS: ArtifactOriginKind[] = ['agent', 'during-session', 'recent', 'unknown'];

// The latest session with a turn running when a file was last written. Timing, not proof of authorship.
// File times on some systems tick coarser than the clock that stamps events, hence the tolerance at both ends.
export function sessionFor(modifiedAt: string, sessions: SessionWindow[], toleranceMs = 0): ArtifactOrigin['session'] {
  const at = Date.parse(modifiedAt);
  const inside = (w: { from: string; to: string }) => at >= Date.parse(w.from) - toleranceMs && at <= Date.parse(w.to) + toleranceMs;
  const hit = sessions.filter((s) => (s.turns ?? [s]).some(inside)).sort((a, b) => b.from.localeCompare(a.from))[0];
  return hit ? { id: hit.id, title: hit.title } : null;
}
