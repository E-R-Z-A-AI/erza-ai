import fs from 'node:fs';
import path from 'node:path';
import type { AppRelease, FeedEntry } from '../../contracts/desktop.ts';
import type { DesktopConfig } from '../../server/src/shared/config/desktop.ts';
import { compareVersions, entryAddress, feedFolder, installerAddress, parseEntry } from './feed.ts';
import { download, readText, type FetchLimits } from './fetch.ts';
import { publisherProblem, readSignature, signatureKind, UNSIGNED, type Signature } from './signature.ts';

// A feed entry is a few hundred bytes; anything far larger is not one.
const ENTRY_MAX_BYTES = 64 * 1024;

export type UpdateSettings = Pick<DesktopConfig, 'desktopUpdates' | 'desktopUpdateUrl' | 'desktopUpdateChannel' | 'desktopUpdateFeedTimeoutMs' | 'desktopUpdateDownloadTimeoutMs' | 'desktopUpdateRedirects'> & { probeTimeoutMs: number };

export interface UpdatesOptions {
  settings: UpdateSettings;
  version: string;
  // The running ERZA.exe, whose publisher a new installer must match.
  exe: string;
  downloads: string;
  tell: (release: AppRelease) => void;
}

// Checks only ask; the installer is fetched and checked when the person chooses Update and restart.
export class DesktopUpdates {
  private readonly o: UpdatesOptions;
  private readonly self: Promise<Signature | null>;
  private found: { entry: FeedEntry; folder: URL } | null = null;
  private current: AppRelease;

  constructor(o: UpdatesOptions) {
    this.o = o;
    this.self = readSignature(o.exe, o.settings.probeTimeoutMs).catch(() => null);
    this.current = { version: o.version, signature: 'none', newer: null, checkedAt: null, problem: null };
  }

  release(): AppRelease { return this.current; }

  private limits(timeoutMs: number): FetchLimits {
    return { timeoutMs, redirects: this.o.settings.desktopUpdateRedirects, userAgent: `ERZA/${this.o.version} (win32; ${process.arch}; ${this.o.settings.desktopUpdateChannel})` };
  }

  private publish(next: Partial<AppRelease>): AppRelease {
    this.current = { ...this.current, ...next };
    this.o.tell(this.current);
    return this.current;
  }

  async check(): Promise<AppRelease> {
    const s = this.o.settings;
    const signature = signatureKind(await this.self);
    const checkedAt = new Date().toISOString();
    if (s.desktopUpdates === 'off') return this.publish({ signature, newer: null, checkedAt, problem: 'Update checks are off (ACC_DESKTOP_UPDATES=off).' });
    const address = s.desktopUpdateUrl ?? this.builtWith();
    if (!address) return this.publish({ signature, newer: null, checkedAt, problem: 'This build has no update address (ACC_DESKTOP_UPDATE_URL), so it cannot look for a newer version.' });
    try {
      const folder = feedFolder(address);
      const entry = parseEntry(JSON.parse(await readText(entryAddress(folder, s.desktopUpdateChannel), this.limits(s.desktopUpdateFeedTimeoutMs), ENTRY_MAX_BYTES)));
      if (compareVersions(entry.version, this.o.version) <= 0) { this.found = null; return this.publish({ signature, newer: null, checkedAt, problem: null }); }
      this.found = { entry, folder };
      const newer = { version: entry.version, releaseDate: entry.releaseDate, download: installerAddress(folder, entry).href };
      return this.publish({ signature, newer, checkedAt, problem: signature === 'none' ? `This build of ERZA is not signed, so it does not update itself. Download ERZA ${entry.version} and install it; your data stays.` : null });
    } catch (e) {
      return this.publish({ signature, checkedAt, problem: `The update check failed: ${(e as Error).message}` });
    }
  }

  // The address the release was built with, from the app's own package.json.
  private builtWith(): string | null {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(this.o.exe), 'resources', 'app', 'package.json'), 'utf8')) as { erza?: { updateUrl?: string | null } };
      return pkg.erza?.updateUrl || null;
    } catch { return null; }
  }

  // Downloaded, its SHA-512 matched against the feed and its publisher against this app's; a failed check leaves nothing.
  async prepare(): Promise<{ installer: string; version: string }> {
    const found = this.found;
    if (!found) throw new Error('No newer version was found; check again.');
    const self = await this.self;
    if (signatureKind(self) === 'none') throw new Error(UNSIGNED);
    fs.mkdirSync(this.o.downloads, { recursive: true });
    const target = path.join(this.o.downloads, found.entry.file);
    await download(installerAddress(found.folder, found.entry), target, found.entry, this.limits(this.o.settings.desktopUpdateDownloadTimeoutMs));
    const problem = publisherProblem(self, await readSignature(target, this.o.settings.probeTimeoutMs).catch((e: Error) => ({ status: `unreadable: ${e.message}`, thumbprint: null, subject: null, issuer: null })));
    if (problem) { fs.rmSync(target, { force: true }); throw new Error(problem); }
    return { installer: target, version: found.entry.version };
  }
}
