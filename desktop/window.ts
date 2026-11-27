import { BrowserWindow, shell, type Session } from 'electron';
import type { WindowPlace } from './state.ts';

const DEFAULT_PLACE: WindowPlace = { width: 1280, height: 840 };

const originOf = (url: string): string | null => { try { return new URL(url).origin; } catch { return null; } };

// Only https leaves the window, and only to the default browser; every other scheme is refused.
export function openOutside(url: string): void {
  if (/^https:\/\//i.test(url)) void shell.openExternal(url);
}

// Microphone for voice and desktop notifications on ERZA's own page; every other permission is refused.
export function guardSession(session: Session, origin: () => string | null): void {
  const own = (url: string | undefined) => !!url && originOf(url) === origin();
  session.setPermissionRequestHandler((_contents, permission, done, details) => {
    const audioOnly = permission === 'media' && ((details as { mediaTypes?: string[] }).mediaTypes ?? []).every((t) => t === 'audio');
    done((audioOnly || permission === 'notifications') && own(details.requestingUrl));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => (permission === 'media' || permission === 'notifications') && originOf(requestingOrigin) === origin());
}

export function createWindow(place: WindowPlace | null, preload: string, icon: string, origin: () => string | null): BrowserWindow {
  const win = new BrowserWindow({
    ...(place ?? DEFAULT_PLACE), show: false, icon, title: 'ERZA', autoHideMenuBar: true,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, spellcheck: true },
  });
  const contents = win.webContents;
  // Navigation stays on ERZA's own origin; a link elsewhere opens outside, or not at all.
  const keepHome = (event: Electron.Event, url: string) => {
    if (originOf(url) === origin()) return;
    event.preventDefault();
    openOutside(url);
  };
  contents.on('will-navigate', keepHome);
  contents.on('will-redirect', keepHome);
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (originOf(url) === origin()) void win.loadURL(url);
    else openOutside(url);
    return { action: 'deny' };
  });
  return win;
}
