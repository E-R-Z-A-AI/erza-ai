import fs from 'node:fs';
import type { RestartOutcome, RunningVersion, UpdateKind, VersionStatus } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { gitStamp } from '../../shared/git-stamp.ts';
import { RESULT_MARK } from './update-log.ts';
import type { ShellRelease } from './shell-release.ts';
import { compareVersions, type Snapshot } from './version.ts';
import { gitIn, readDependencies, readHistory, readSnapshot, type Git } from './version-read.ts';

// Only the tail is read: the log grows by a few lines per restart.
export function lastOutcome(log: string): RestartOutcome | null {
  let text = '';
  try {
    const fd = fs.openSync(log, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.min(size, 64 * 1024));
      fs.readSync(fd, buf, 0, buf.length, size - buf.length);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const line = text.split('\n').reverse().find((l) => l.includes(RESULT_MARK));
  try { return line ? JSON.parse(line.slice(line.indexOf(RESULT_MARK) + RESULT_MARK.length)) as RestartOutcome : null; } catch { return null; }
}

// What this bridge started from, and the folder compared with it on a timer and on request.
export class VersionWatch {
  private readonly config: Config;
  private readonly root: string;
  private readonly git: Git;
  private readonly startedAt = new Date().toISOString();
  private readonly restarted: RestartOutcome | null;
  private running: Promise<Snapshot>;
  private last: { at: number; value: Promise<VersionStatus> } | null = null;
  private timer: NodeJS.Timeout | null = null;
  // Set when the installed app started this server: its release replaces the folder comparison.
  release: ShellRelease | null = null;

  constructor(config: Config, root: string, restartedAs: UpdateKind | null, git: Git = gitIn(config, root)) {
    this.config = config;
    this.root = root;
    this.git = git;
    this.running = readSnapshot(config, root, git);
    // A failed restart is shown once ERZA is started by hand; a good one only by the bridge it started.
    const last = lastOutcome(config.updateLog);
    this.restarted = restartedAs ? { at: this.startedAt, kind: restartedAs, ok: true, commit: null, detail: 'started by the restart helper' } : last && !last.ok ? last : null;
  }

  // The timed look is skipped while the checkout's files and git's HEAD and index are as they were, up to gitMaxAgeMs.
  start(): void {
    let seen: { stamp: string; at: number } | null = null;
    this.timer = setInterval(() => {
      const stamp = gitStamp(this.root, null);
      if (stamp !== null && seen?.stamp === stamp && Date.now() - seen.at < this.config.gitMaxAgeMs) return;
      seen = stamp === null ? null : { stamp, at: Date.now() };
      void this.status(true).catch(() => {});
    }, this.config.updateCheckMs);
    this.timer.unref();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); }

  async runningVersion(): Promise<RunningVersion> {
    const r = await this.running;
    return { git: r.git, commit: r.commit, subject: r.subject, dirty: r.dirty, startedAt: this.startedAt, build: r.build };
  }

  status(fresh = false): Promise<VersionStatus> {
    if (fresh) this.release?.ask();
    if (fresh || !this.last || Date.now() - this.last.at > this.config.updateCheckMs) {
      const value = this.read();
      this.last = { at: Date.now(), value };
      value.catch(() => { if (this.last?.value === value) this.last = null; });
    }
    const release = this.release;
    return release ? this.last.value.then((s) => ({ ...release.overlay(s), desktopApp: true })) : this.last.value;
  }

  private async read(): Promise<VersionStatus> {
    const [running, disk] = await Promise.all([this.running, readSnapshot(this.config, this.root, this.git)]);
    const history = await readHistory(this.git, running.commit, disk.commit, this.config.updateCommitsShown);
    const dependencies = readDependencies(this.root);
    return {
      ...compareVersions(running, disk, history, dependencies),
      running: await this.runningVersion(),
      disk: { commit: disk.commit, dirty: disk.dirty },
      dependencies,
      checkedAt: new Date().toISOString(),
      lastRestart: this.restarted && { ...this.restarted, commit: this.restarted.ok ? running.commit : this.restarted.commit },
    };
  }
}
