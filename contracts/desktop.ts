// The desktop app and the server it starts, over the child's IPC channel; the pairing code crosses only here.
export type ServerToShell =
  | { type: 'ready'; url: string; pairing: string }
  | { type: 'pairing'; pairing: string }
  | { type: 'busy'; message: string }
  | { type: 'restart-wanted' }
  | { type: 'check-update' }
  // The data folder is backed up; the shell downloads, checks and installs, or answers update-failed.
  | { type: 'install-update'; backup: string };
export type ShellToServer =
  | { type: 'pair' }
  | { type: 'stop'; force: boolean }
  | { type: 'release'; release: AppRelease }
  | { type: 'update-ready' }
  | { type: 'update-failed'; error: string };
// Set by the shell on the server it starts; it counts only together with the IPC channel only the shell holds.
export const DESKTOP_SHELL_ENV = 'ERZA_DESKTOP_SHELL';
// The installed app's login item: the shell sets it from the window, `erza autostart` from the command line, under one name.
// Must equal appId in desktop/electron-builder.json: Windows shows toasts only for the app id its Start menu shortcut carries.
export const APP_USER_MODEL_ID = 'erza.desktop';
export const LOGIN_ITEM = { name: 'ERZA', args: ['--hidden'] } as const;

// trusted: a certificate Windows trusts; test: one it does not (a test build); none: unsigned (a test build).
export type AppSignature = 'trusted' | 'test' | 'none';
// <channel>.json in the update feed folder; file sits beside it, sha512 is base64 as electron-builder writes it.
export interface FeedEntry { version: string; file: string; sha512: string; size: number; releaseDate: string }
// What the installed app runs and what its last update check found.
export interface AppRelease {
  version: string;
  signature: AppSignature;
  newer: { version: string; releaseDate: string; download: string } | null;
  checkedAt: string | null;
  // Why the check or an update cannot go on, as the person reads it.
  problem: string | null;
}
