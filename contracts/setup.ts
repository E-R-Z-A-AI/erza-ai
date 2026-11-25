import type { CheckState } from './lifecycle.ts';

export const SETUP_STEPS = ['welcome', 'computer', 'agents', 'keys', 'project', 'safety', 'done'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];
export const SETUP_LANGUAGES = ['en', 'ar'] as const;
export type SetupLanguage = (typeof SETUP_LANGUAGES)[number];
export interface SetupState { version: 1; language: SetupLanguage; step: SetupStepId; skipped: string[]; finishedAt: string | null }

export type Need = 'required' | 'recommended' | 'optional';
// command is the exact line that will run, shown before it runs; null means only the page can be opened.
export interface InstallOffer { command: string | null; page: string; elevates: boolean }
// An agent program the installer leaves out, fetched from the npm registry at the version and sha512 the lockfile pins, into target.
export interface DownloadOffer { package: string; version: string; url: string; integrity: string; target: string }
// signIn: the exact sign-in command a terminal would run. hint: a line to copy, for a program setup does not install.
export interface SetupRow { id: string; label: string; need: Need; state: CheckState; detail: string; install: InstallOffer | null; signIn: string | null; hint: string | null; download: DownloadOffer | null; off: boolean }
// autoOpen: no setup.json and no project yet, so setup opens by itself. GET /api/setup?only=state answers this alone, without running a check.
export interface SetupStateResponse { state: SetupState; autoOpen: boolean }
// sandbox: what the Safety screen may offer. recheckMs: how often a row whose install was started is checked again.
export interface SetupScreenResponse extends SetupStateResponse {
  computer: SetupRow[]; agents: SetupRow[]; winget: boolean; checkedAt: string; recheckMs: number;
  sandbox: { available: boolean; everySession: boolean };
}
export interface SetupLaunchResponse { command: string }
