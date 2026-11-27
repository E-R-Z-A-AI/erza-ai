import path from 'node:path';
import { app, dialog, ipcMain, session, shell, type BrowserWindow, type IpcMainInvokeEvent, type Tray } from 'electron';
import { loadConfig, dataDirOf, type Config } from '../server/src/shared/config.ts';
import { loadEnvFile } from '../server/src/shared/env-file.ts';
import { findOnPath } from '../server/src/shared/executables.ts';
import { lockHolder } from '../server/src/shared/process-lock.ts';
import { applySaved } from '../server/src/shared/saved-settings.ts';
import { APP_USER_MODEL_ID, LOGIN_ITEM } from '../contracts/desktop.ts';
import { appendLog, childEnv, choosePort, portFree, ServerChild } from './bridge.ts';
import { readShellState, writeShellState, type ShellState } from './state.ts';
import { createTray } from './tray.ts';
import { createWindow, guardSession } from './window.ts';
import { startHelper } from './updates/launch.ts';
import { HELPER_FILE } from './updates/plan.ts';
import { DesktopUpdates } from './updates/updates.ts';

// Bundled to desktop/dist/main.js, beside the server tree it starts.
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HIDDEN = LOGIN_ITEM.args[0];
// setInterval's ceiling; a longer wait would fire at once.
const MAX_TIMER_MS = 2 ** 31 - 1;
const LOGIN = { args: [...LOGIN_ITEM.args] };
const STARTED_WITH = { ...process.env };
const dataDir = dataDirOf(process.env);
const shellDir = path.join(dataDir, 'desktop');
// An update replaces the app's folder, so the installed app keeps .env in the data folder; a checkout keeps its own.
const envFile = app.isPackaged ? path.join(dataDir, '.env') : null;
const icon = (name: string) => path.join(ROOT, 'desktop', 'installer', name);

let config: Config;
let state: ShellState;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: ServerChild | null = null;
let origin: string | null = null;
let quitting = false;
let ready = false;
let updates: DesktopUpdates | null = null;

const log = (line: string) => { try { appendLog(path.join(shellDir, 'shell.log'), `${new Date().toISOString()} ${line}\n`, config?.desktopLogBytes ?? null); } catch { /* a log that cannot be written stops nothing */ } };
const save = () => { try { writeShellState(shellDir, state); } catch (e) { log(`state.json not written: ${(e as Error).message}`); } };

// The shell reads the settings the way the server will: the environment, then .env, then what Settings saved.
function readConfig(): Config {
  const env = { ...process.env };
  loadEnvFile(envFile ?? path.join(ROOT, '.env'), env);
  applySaved(env);
  return loadConfig(env);
}

function show(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const loginOn = () => app.getLoginItemSettings(LOGIN).openAtLogin;
const setLogin = (on: boolean) => app.setLoginItemSettings({ openAtLogin: on, ...LOGIN, name: LOGIN_ITEM.name });

// Only ERZA's own page may ask, and only these two things.
function fromPage(event: IpcMainInvokeEvent): void {
  let from: string | null = null;
  try { from = new URL(event.senderFrame?.url ?? '').origin; } catch { /* not a page */ }
  if (!origin || from !== origin) throw new Error('Not ERZA\'s page.');
}

async function quit(): Promise<void> {
  if (!server?.running) { quitting = true; app.quit(); return; }
  server.stop(false);
}

async function onBusy(message: string): Promise<void> {
  show();
  const answer = await dialog.showMessageBox({ type: 'warning', title: 'ERZA', message: 'Quit ERZA?', detail: message, buttons: ['Cancel them and quit', 'Keep ERZA running'], defaultId: 1, cancelId: 1 });
  if (answer.response === 0) server?.stop(true);
}

async function onStopped(code: number | null): Promise<void> {
  log(`server stopped unexpectedly (exit ${code})`);
  const answer = await dialog.showMessageBox({ type: 'error', title: 'ERZA', message: 'ERZA stopped unexpectedly.', detail: server?.lastLines().join('\n') ?? '', buttons: ['Start again', 'Open the logs folder', 'Quit'], defaultId: 0, cancelId: 2 });
  if (answer.response === 0) { ready = false; server?.start(); }
  else if (answer.response === 1) { void shell.openPath(dataDir); quitting = true; app.quit(); }
  else { quitting = true; app.quit(); }
}

async function startFailed(): Promise<void> {
  if (ready) return;
  const answer = await dialog.showMessageBox({ type: 'error', title: 'ERZA', message: 'ERZA could not start.', detail: server?.lastLines().join('\n') || 'It wrote nothing.', buttons: ['Open the logs folder', 'Quit'], defaultId: 0, cancelId: 1 });
  if (answer.response === 0) void shell.openPath(dataDir);
  quitting = true;
  server?.kill();
  app.quit();
}

// The new app starts as this one was started; the helper's own node.exe must run as Node.js.
const helperEnv = (): NodeJS.ProcessEnv => { const env = { ...STARTED_WITH }; delete env.ELECTRON_RUN_AS_NODE; return env; };

// The server backed up the data and passed the busy rule; a failed download or check leaves this version running.
async function installUpdate(backup: string): Promise<void> {
  if (!updates || !server) return;
  try {
    const { installer, version } = await updates.prepare();
    log(`update ${version} checked; handing over to the update helper`);
    startHelper({
      waitPid: process.pid, installer, version, appDir: path.dirname(process.execPath), exe: path.basename(process.execPath),
      dataDir, backupDir: config.backupDir, backup, envFile: envFile ?? path.join(dataDir, '.env'), port: state.port ?? config.port, log: config.updateLog,
      installTimeoutMs: config.desktopUpdateInstallTimeoutMs, checkTimeoutMs: config.updateStartCheckTimeoutMs, startTimeoutMs: config.desktopStartTimeoutMs, pollMs: config.serviceHealthPollMs,
    }, { node: path.join(process.resourcesPath, 'node', 'node.exe'), helper: path.join(ROOT, 'desktop', 'dist', HELPER_FILE) }, path.join(shellDir, 'updates', 'run'), helperEnv());
    server.send({ type: 'update-ready' });
    quitting = true;
    server.stop(true);
  } catch (e) {
    log(`update refused: ${(e as Error).message}`);
    server.send({ type: 'update-failed', error: (e as Error).message });
  }
}

async function boot(): Promise<void> {
  await app.whenReady();
  try { config = readConfig(); } catch (e) {
    dialog.showErrorBox('ERZA could not start', `${(e as Error).message}\nFix it in ${envFile ?? path.join(ROOT, '.env')} and start again.`);
    app.quit();
    return;
  }
  // One ERZA per data folder: a running ERZA, from a terminal or in the background, keeps it, and the app does not start a second one.
  const holder = lockHolder(path.join(dataDir, '.lock'));
  if (holder !== null) {
    const answer = await dialog.showMessageBox({ type: 'info', title: 'ERZA', message: 'ERZA is already running on this computer.', detail: `Process ${holder} uses ${dataDir}. Stop it first, or open it in your browser.`, buttons: ['Open in the browser', 'Quit'], defaultId: 0, cancelId: 1 });
    if (answer.response === 0) void shell.openExternal(`http://127.0.0.1:${config.port}/`);
    app.quit();
    return;
  }
  state = readShellState(shellDir);
  const port = await choosePort(state.port, config.port, config.desktopPortTries, (p) => portFree(config.host, p));
  if (port === null) {
    dialog.showErrorBox('ERZA could not start', `No port from ${config.port} to ${config.port + config.desktopPortTries} is free. Close the program that uses them, or set ACC_PORT in ${envFile ?? '.env'}.`);
    app.quit();
    return;
  }
  if (port !== state.port) { state.port = port; save(); }
  origin = `http://127.0.0.1:${port}`;
  guardSession(session.defaultSession, () => origin);

  win = createWindow(state.window, path.join(ROOT, 'desktop', 'preload.cjs'), icon('icon.png'), () => origin);
  win.on('close', (event) => {
    if (win) { state.window = win.getNormalBounds(); save(); }
    if (quitting) return;
    event.preventDefault();
    if (!config.desktopCloseToTray) { void quit(); return; }
    win?.hide();
    if (!state.trayHintShown) {
      tray?.displayBalloon({ title: 'ERZA is still running', content: 'It stays beside the clock, so schedules and phone approvals go on. Quit it from this icon.' });
      state.trayHintShown = true;
      save();
    }
  });

  tray = createTray(icon('tray.png'), app.getVersion(), {
    open: show,
    startAtLogin: loginOn,
    setStartAtLogin: setLogin,
    checkUpdates: () => { void updates?.check(); show(); if (origin) void win?.loadURL(`${origin}/#/settings`); },
    openLogs: () => void shell.openPath(dataDir),
    quit: () => void quit(),
  });

  ipcMain.handle('erza:show', (event) => { fromPage(event); show(); });
  ipcMain.handle('erza:start-at-login', (event) => { fromPage(event); return loginOn(); });
  ipcMain.handle('erza:set-start-at-login', (event, on: unknown) => {
    fromPage(event);
    if (typeof on !== 'boolean') throw new Error('on must be true or false.');
    setLogin(on);
    return loginOn();
  });

  const node = app.isPackaged ? path.join(process.resourcesPath, 'node', 'node.exe') : findOnPath('node') ?? 'node';
  server = new ServerChild({ node, main: path.join(ROOT, 'server', 'src', 'main.ts'), cwd: ROOT, env: childEnv(STARTED_WITH, port, envFile), outputLog: config.updateOutputLog, logBytes: config.desktopLogBytes, stopTimeoutMs: config.desktopStopTimeoutMs }, {
    message: (m) => {
      if (m.type === 'ready') {
        ready = true;
        log(`server ready on ${m.url}`);
        void win?.loadURL(m.pairing);
        if (!process.argv.includes(HIDDEN)) win?.once('ready-to-show', show);
        if (updates) { server?.send({ type: 'release', release: updates.release() }); void updates.check(); }
      } else if (m.type === 'pairing') void win?.loadURL(m.pairing);
      else if (m.type === 'check-update') void updates?.check();
      else if (m.type === 'install-update') void installUpdate(m.backup);
      else if (m.type === 'busy') void onBusy(m.message);
      else if (m.type === 'restart-wanted') { ready = false; log('server restarting'); }
    },
    exit: (code, wanted) => {
      if (wanted === 'restart') return;
      if (wanted === 'stop' || quitting) { quitting = true; app.quit(); return; }
      void onStopped(code);
    },
  });
  if (app.isPackaged) {
    updates = new DesktopUpdates({ settings: config, version: app.getVersion(), exe: process.execPath, downloads: path.join(shellDir, 'updates'), tell: (release) => server?.send({ type: 'release', release }) });
    setInterval(() => void updates?.check(), Math.min(config.desktopUpdateCheckHours * 3_600_000, MAX_TIMER_MS)).unref();
  }
  log(`starting ${node} on port ${port}`);
  server.start();
  setTimeout(() => void startFailed(), config.desktopStartTimeoutMs).unref();
}

app.enableSandbox();
app.setAppUserModelId(APP_USER_MODEL_ID);
app.setPath('userData', path.join(shellDir, 'profile'));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.on('window-all-closed', () => { /* ERZA stays in the tray */ });
  app.on('before-quit', (event) => { if (!quitting && server?.running) { event.preventDefault(); void quit(); } });
  void boot();
}
