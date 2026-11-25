import type { PageBuild, VersionChange, VersionCommit, VersionStatus } from '../../../../contracts/api.ts';

// What one look at the folder finds. fingerprint stands for the uncommitted changes, empty when there are none.
export interface Snapshot { git: boolean; commit: string | null; subject: string | null; dirty: boolean; fingerprint: string; build: PageBuild | null; pageStale: boolean }
// ahead: commits on disk the running one lacks; behind: the reverse. Null when git could not tell.
export interface History { ahead: number | null; behind: number | null; shown: VersionCommit[] }
export type Dependencies = VersionStatus['dependencies'];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const short = (commit: string | null) => commit?.slice(0, 7) ?? 'unknown';

// Every package npm recorded in node_modules must match the lock; optional ones (other platforms) may be absent.
export function lockDiffers(lock: Record<string, { version?: string; optional?: boolean }>, installed: Record<string, { version?: string }>): boolean {
  for (const [name, want] of Object.entries(lock)) {
    if (!name) continue;
    const have = installed[name];
    if (!have) { if (!want.optional) return true; continue; }
    if (have.version !== want.version) return true;
  }
  return Object.keys(installed).some((name) => name && !(name in lock));
}

export function compareVersions(running: Snapshot, disk: Snapshot, history: History, dependencies: Dependencies): Pick<VersionStatus, 'state' | 'summary' | 'commits' | 'changes' | 'note'> {
  const changes: VersionChange[] = [];
  const moved = running.commit !== disk.commit;
  const ahead = history.ahead ?? 0;
  if (moved && ahead > 0 && history.behind === 0) changes.push({ kind: 'commits', text: `${plural(ahead, 'new commit')} since ERZA started` });
  else if (moved) changes.push({ kind: 'moved', text: `The folder is on commit ${short(disk.commit)}; ERZA runs ${short(running.commit)}${history.behind ? `, ${plural(history.behind, 'commit')} the folder no longer has` : ''}` });
  if (running.fingerprint !== disk.fingerprint) {
    changes.push({ kind: 'uncommitted', text: disk.dirty ? 'Uncommitted changes in the folder' : 'The uncommitted changes ERZA started with are no longer in the folder' });
  }
  if (disk.pageStale) changes.push({ kind: 'page', text: disk.build ? 'The page build is older than the code' : 'The page has no build stamp; build it again' });
  if (dependencies === 'changed') changes.push({ kind: 'dependencies', text: 'package-lock.json differs from what node_modules was installed from; run npm install first' });

  const kinds = new Set(changes.map((c) => c.kind));
  const summary = !changes.length ? 'ERZA runs the code in its folder.'
    : kinds.has('commits') ? `A newer ERZA is in its folder: ${plural(ahead, 'change')}`
      : kinds.has('uncommitted') && disk.dirty ? 'A newer ERZA is in its folder: uncommitted changes'
        : kinds.has('moved') || kinds.has('uncommitted') ? 'A different ERZA is in its folder'
          : kinds.has('page') ? 'The page build is older than ERZA\'s code'
            : 'ERZA\'s dependencies changed';
  const notes = [
    ...(running.git ? [] : ['This folder is not a git checkout, so ERZA cannot tell which code it holds; only the page build is compared.']),
    ...(dependencies === 'unknown' ? ['node_modules has no record of what it was installed from, so changed dependencies cannot be told.'] : []),
  ];
  return {
    state: changes.length ? 'newer' : 'same',
    summary,
    commits: moved && history.behind === 0 ? { count: ahead, shown: history.shown } : { count: 0, shown: [] },
    changes,
    note: notes.join(' ') || null,
  };
}
