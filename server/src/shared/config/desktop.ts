import { choice, flag, int, list, note } from './parse.ts';

// %NAME% is read from the environment; a folder naming an unset variable is left out.
const SEARCH_DIRS = String.raw`%ProgramFiles%,%ProgramFiles(x86)%,%LOCALAPPDATA%\Programs,%LOCALAPPDATA%\Microsoft\WinGet\Links,%LOCALAPPDATA%\Microsoft\WindowsApps,%npm_config_prefix%,%APPDATA%\npm,%USERPROFILE%\.local\bin,%USERPROFILE%\scoop\shims`;

export const UI_LANGUAGES = ['auto', 'en', 'ar'] as const;
export const UPDATE_MODES = ['ask', 'off'] as const;
export const UPDATE_CHANNELS = ['stable', 'beta'] as const;

export interface DesktopConfig {
  desktopPortTries: number;
  desktopStartTimeoutMs: number;
  desktopCloseToTray: boolean;
  desktopLogBytes: number;
  desktopStopTimeoutMs: number;
  envFile: string | null;
  setupWinget: boolean;
  setupRecheckMs: number;
  setupDownloadTimeoutMs: number;
  setupNpmRegistry: string;
  setupMinWindowsBuild: number;
  setupSearchDirs: string[];
  uiLanguage: (typeof UI_LANGUAGES)[number];
  desktopUpdates: (typeof UPDATE_MODES)[number];
  desktopUpdateChannel: (typeof UPDATE_CHANNELS)[number];
  desktopUpdateUrl: string | null;
  desktopUpdateCheckHours: number;
  desktopUpdateFeedTimeoutMs: number;
  desktopUpdateDownloadTimeoutMs: number;
  desktopUpdateInstallTimeoutMs: number;
  desktopUpdateRedirects: number;
  // Read by npm run desktop:package only; with no certificate the build is unsigned and says so.
  desktopSignThumbprint: string | null;
  desktopSignCertFile: string | null;
  desktopSignCertPassword: string | null;
  desktopSignTimestampUrl: string | null;
}

// Read by the server and by the desktop shell, which imports this file alone.
export function desktopConfig(env: NodeJS.ProcessEnv): DesktopConfig {
  return {
    desktopPortTries: int(env, 'ACC_DESKTOP_PORT_TRIES', 20),
    desktopStartTimeoutMs: int(env, 'ACC_DESKTOP_START_TIMEOUT_MS', 60_000),
    desktopCloseToTray: flag(env, 'ACC_DESKTOP_CLOSE_TO_TRAY', true),
    desktopLogBytes: int(env, 'ACC_DESKTOP_LOG_BYTES', 5_000_000),
    desktopStopTimeoutMs: int(env, 'ACC_DESKTOP_STOP_TIMEOUT_MS', 15_000),
    envFile: env.ACC_ENV_FILE || null,
    setupWinget: flag(env, 'ACC_SETUP_WINGET', true),
    setupRecheckMs: int(env, 'ACC_SETUP_RECHECK_MS', 5_000),
    setupDownloadTimeoutMs: int(env, 'ACC_SETUP_DOWNLOAD_TIMEOUT_MS', 600_000),
    setupNpmRegistry: env.ACC_SETUP_NPM_REGISTRY?.trim() || 'https://registry.npmjs.org/',
    setupMinWindowsBuild: int(env, 'ACC_SETUP_MIN_WINDOWS_BUILD', 17_763),
    setupSearchDirs: (note('ACC_SETUP_SEARCH_DIRS', 'text', SEARCH_DIRS), list(env.ACC_SETUP_SEARCH_DIRS || SEARCH_DIRS)),
    uiLanguage: choice(env, 'ACC_UI_LANGUAGE', UI_LANGUAGES, 'auto'),
    desktopUpdates: choice(env, 'ACC_DESKTOP_UPDATES', UPDATE_MODES, 'ask'),
    desktopUpdateChannel: choice(env, 'ACC_DESKTOP_UPDATE_CHANNEL', UPDATE_CHANNELS, 'stable'),
    desktopUpdateUrl: env.ACC_DESKTOP_UPDATE_URL || null,
    desktopUpdateCheckHours: int(env, 'ACC_DESKTOP_UPDATE_CHECK_HOURS', 24),
    desktopUpdateFeedTimeoutMs: int(env, 'ACC_DESKTOP_UPDATE_FEED_TIMEOUT_MS', 15_000),
    desktopUpdateDownloadTimeoutMs: int(env, 'ACC_DESKTOP_UPDATE_DOWNLOAD_TIMEOUT_MS', 900_000),
    desktopUpdateInstallTimeoutMs: int(env, 'ACC_DESKTOP_UPDATE_INSTALL_TIMEOUT_MS', 600_000),
    desktopUpdateRedirects: int(env, 'ACC_DESKTOP_UPDATE_REDIRECTS', 5, 0),
    desktopSignThumbprint: env.ACC_DESKTOP_SIGN_THUMBPRINT || null,
    desktopSignCertFile: env.ACC_DESKTOP_SIGN_CERT_FILE || null,
    desktopSignCertPassword: env.ACC_DESKTOP_SIGN_CERT_PASSWORD || null,
    desktopSignTimestampUrl: env.ACC_DESKTOP_SIGN_TIMESTAMP_URL || null,
  };
}
