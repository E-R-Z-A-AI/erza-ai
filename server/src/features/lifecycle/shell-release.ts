import type { VersionStatus } from '../../../../contracts/api.ts';
import type { AppRelease, ServerToShell, ShellToServer } from '../../../../contracts/desktop.ts';

// The installed app's version and update check, told by the shell over IPC; a checkout never hears from one.
export class ShellRelease {
  private release: AppRelease | null = null;
  private waiting: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private readonly send: (m: ServerToShell) => void;

  constructor(send: (m: ServerToShell) => void) { this.send = send; }

  // Only the installed app tells its release; a shell started from a checkout updates the folder as before.
  active(): boolean { return this.release !== null; }

  receive(m: ShellToServer): void {
    if (m.type === 'release') this.release = m.release;
    else if (m.type === 'update-ready') { this.waiting?.resolve(); this.waiting = null; }
    else if (m.type === 'update-failed') { this.waiting?.reject(new Error(m.error)); this.waiting = null; }
  }

  ask(): void { if (this.release) this.send({ type: 'check-update' }); }

  // Why this app cannot install the newer version itself, or null.
  refusal(): string | null {
    const r = this.release;
    if (!r?.newer) return null;
    return r.signature === 'none' ? r.problem ?? 'This build of ERZA is not signed, so it does not update itself.' : null;
  }

  // Resolves once the shell has downloaded the installer and checked its SHA-512 and publisher.
  handOver(backup: string): Promise<void> {
    this.waiting?.reject(new Error('Another update took its place.'));
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.send({ type: 'install-update', backup });
    });
  }

  // In the installed app the version is the release's, not a git folder's.
  overlay(status: VersionStatus): VersionStatus {
    const r = this.release;
    if (!r) return status;
    const base = { ...status, release: r, commits: { count: 0, shown: [] }, dependencies: 'same' as const, note: r.problem };
    if (!r.newer) return { ...base, state: 'same', summary: `ERZA ${r.version} is the newest version${r.checkedAt ? '' : ' this app knows of'}.`, changes: [] };
    return {
      ...base, state: 'newer', summary: `ERZA ${r.newer.version} is out; this computer runs ${r.version}`,
      changes: [{ kind: 'release', text: `ERZA ${r.newer.version}${r.newer.releaseDate ? `, released ${r.newer.releaseDate.slice(0, 10)}` : ''}` }],
    };
  }
}
