import './boot.ts';
import type http from 'node:http';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp, createServices, scheduleEnv } from './app.ts';
import { isActiveSession, type InboxResponse } from '../../contracts/api.ts';
import { DESKTOP_SHELL_ENV, type ServerToShell, type ShellToServer } from '../../contracts/desktop.ts';
import { InboxNotifier, sendNote } from './features/inbox/index.ts';
import { forgetRemovedIndexes } from './features/knowledge/index.ts';
import { busyMessage, cleanupOnStart, machineProbes, prepareDataFolder, releaseFolderLock, REPO_ROOT, RESTARTED_ENV, ShellRelease, Supervisor, takeFolderLock, VersionWatch } from './features/lifecycle/index.ts';
import { cachedToolchain } from './features/runtimes/index.ts';
import { createProviders } from './features/sessions/index.ts';
import { ENVIRONMENT } from './load-env.ts';
import { loadConfig } from './shared/config.ts';
import { egressFetch } from './shared/net-guard/index.ts';
import { folderWatch } from './shared/folder-watch.ts';
import { openBrowser } from './shared/open-browser.ts';
import { PAIR_PAGE, TOKEN_HEADER } from './shared/security.ts';
import { Store } from './shared/store.ts';
import { restrictToOwner } from './features/auth/index.ts';
import { checkStart } from './start-check.ts';

// Started by the desktop app: it shows the window, so the pairing address goes to it alone, never to the output log.
const shell = process.send && process.env[DESKTOP_SHELL_ENV] === '1' ? (message: ServerToShell) => process.send!(message) : null;
const fail = (message: string): never => { console.error(`ERZA could not start: ${message}`); process.exit(1); };

const config = loadConfig();
for (const s of config.skippedServices) console.warn(`[services] ${s.name} is not started: ${s.reason}`);
if (process.argv.includes('--check')) {
  try { console.log(checkStart(config)); process.exit(0); } catch (error) { fail((error as Error).message); }
}
try { prepareDataFolder(config.dataDir); } catch (error) { fail((error as Error).message); }
try { const note = takeFolderLock(config.dataDir); if (note) console.log(note); } catch (error) { fail((error as Error).message); }
process.on('exit', () => releaseFolderLock(config.dataDir));
// Checked before the token is written: a second start must not take the token from a running ERZA.
if (!(await machineProbes(config).portFree(config.host, config.port))) fail(`port ${config.port} is already in use. ERZA may already be running (npm run erza -- status); otherwise set ACC_PORT in .env.`);
for (const note of cleanupOnStart(config)) console.log(note);

const restartedAs = process.env[RESTARTED_ENV];
delete process.env[RESTARTED_ENV];
const version = new VersionWatch(config, REPO_ROOT, restartedAs === 'update' || restartedAs === 'restart' ? restartedAs : null);
if (shell) version.release = new ShellRelease(shell);
version.start();
void version.runningVersion().then((r) => console.log(r.git
  ? `Running commit ${r.commit?.slice(0, 7)}${r.dirty ? ' with uncommitted changes' : ''}; page built ${r.build ? `${r.build.builtAt} from ${r.build.commit?.slice(0, 7) ?? 'an unknown commit'}` : 'without a stamp'}.`
  : 'This folder is not a git checkout, so ERZA cannot tell which version it runs.'), () => {});

const store = new Store(config.dataDir);
const token = store.issueToken();
const tokenProblem = restrictToOwner(path.join(store.dir, 'token'));
if (tokenProblem) console.warn(tokenProblem);
const services = createServices(config, store, createProviders(config), ENVIRONMENT, process.env);
const { registry, operations, sessions } = services;
if (registry.recovered) console.warn(`projects.json could not be read; it was kept as ${registry.recovered} and the registry starts empty.`);
if (services.schedules.store.recovered) console.warn(`schedules.json could not be read; it was kept as ${services.schedules.store.recovered} and no schedules are loaded.`);
const drafts = services.merges.sweep();
if (drafts) console.log(`Removed ${drafts} expired skill-merge draft${drafts === 1 ? '' : 's'}.`);
const marks = services.approvals.prune((id) => sessions.get(id) !== undefined);
if (marks) console.log(`Removed ${marks} approval mark${marks === 1 ? '' : 's'} of deleted sessions.`);
const records = services.handoffRecords.prune();
if (records) console.log(`Removed ${records} handoff record${records === 1 ? '' : 's'} older than ACC_HANDOFF_ARCHIVE_DAYS.`);
const indexes = forgetRemovedIndexes(config.dataDir, registry.list().map((p) => p.id));
if (indexes) console.log(`Removed ${indexes} knowledge index${indexes === 1 ? '' : 'es'} of removed projects.`);

const supervisor = new Supervisor(config.services, {
  startTimeoutMs: config.serviceStartTimeoutMs, pollMs: config.serviceHealthPollMs,
  backoffMs: config.serviceBackoffMs, backoffMaxMs: config.serviceBackoffMaxMs, restartLimit: config.serviceRestartLimit, minUptimeMs: config.serviceMinUptimeMs,
}, (line) => console.log(`[services] ${line}`));
// Whatever ends the process, what the supervisor started ends with it.
process.on('exit', () => supervisor.stop());
void supervisor.start();
void services.speech.resume();

services.heads.start();
services.graph.start();
services.background.start();
services.improvement.start();
services.schedules.start(scheduleEnv(services));
services.workflowRuns.triggers.start();
services.serviceConnections.poller.start();
services.approvalChannels.start();
const sweepRuns = () => void services.workflowRuns.service.sweep().catch((e: Error) => console.warn(`Workflow runs could not be swept: ${e.message}`));
const workflowSweep = setInterval(sweepRuns, config.workflowSweepMs);
workflowSweep.unref();
sweepRuns();
void services.workflowRuns.reap().catch((e: Error) => console.warn(`Workflow runs left over from before the restart could not be cleaned up: ${e.message}`));
// Model lists start the runtimes once, so team mode's profile list is complete before a lead asks for it.
void services.agents.list().catch((e: Error) => console.warn(`The agent list could not be loaded ahead of time: ${e.message}`));
void services.sessionSearch.sync().catch((e: Error) => console.warn(`Past conversations could not be indexed: ${e.message}`));
void services.models.prewarm().catch((e: Error) => console.warn(`The chat model could not be loaded ahead of time: ${e.message}`));
void services.browser.sessions.recover().then((n) => { if (n) console.warn(`${n} agent browser session${n === 1 ? '' : 's'} from before the restart closed and cleaned up.`); }, (e: Error) => console.warn(`Agent browser leftovers could not be cleaned up: ${e.message}`));
void services.isolation.orphans(registry.list(), (id) => sessions.get(id) !== undefined).then((found) => {
  if (found.length) console.warn(`${found.length} orphaned ERZA worktree${found.length === 1 ? '' : 's'}, listed on the Projects page for cleanup:\n${found.map((o) => `  ${o.path} (${o.reason})`).join('\n')}`);
}, (e: Error) => console.warn(`Orphaned ERZA worktrees could not be looked for: ${e.message}`));

let notifier: InboxNotifier | null = null;
let stopping = false;
const stop = async (reason: string) => {
  if (stopping) { console.log('Stopping now, without waiting.'); process.exit(1); }
  stopping = true;
  console.log(`ERZA is stopping (${reason}); press Ctrl+C again to stop at once.`);
  setTimeout(() => process.exit(1), config.shutdownGraceMs * 2).unref();
  operations.cancelAll();
  services.schedules.stop();
  clearInterval(workflowSweep);
  services.heads.stop();
  folderWatch.closeAll();
  services.graph.stop();
  services.background.stop();
  services.improvement.stop();
  notifier?.stop();
  services.workflowRuns.triggers.stop();
  services.serviceConnections.poller.stop();
  services.approvalChannels.stop();
  await sessions.shutdown(`ERZA is stopping (${reason})`);
  await services.browser.sessions.stopAll().catch(() => {});
  // Work already queued finishes before its database closes, within the grace.
  await Promise.race([Promise.all([services.graph.idle(), services.background.idle()]), new Promise((r) => setTimeout(r, config.shutdownGraceMs))]);
  await services.workflowRuns.close().catch(() => {});
  await services.databases.close().catch((e: Error) => console.warn(`The structured database did not close cleanly: ${e.message}`));
  supervisor.stop();
  // Released before the port, which the restart helper waits on: the next ERZA must find the folder free.
  releaseFolderLock(config.dataDir);
  server.close();
  (server as http.Server).closeAllConnections?.();
  console.log('ERZA stopped.');
  process.exit(0);
};

const app = createApp({
  ...services, token, toolchain: cachedToolchain(config, () => sessions.adapters().filter((a) => !a.profileOnly)), shutdown: (reason) => void stop(reason), version,
  shellRestart: shell ? () => shell({ type: 'restart-wanted' }) : undefined,
});
// Opening the embedded database holds the event loop (about 1.6 s the first time, 0.1 s after), so it happens before any request can wait on it.
if (config.graph || services.databases.exists()) {
  try { await services.graph.repository(); } catch (e) { console.warn(`The structured database could not be opened: ${(e as Error).message}`); }
}
// The port stays open until the folder lock is released (the restart helper waits on it), so requests meanwhile are refused: none may reopen a closed database.
const server = serve({ fetch: (req, env) => (stopping ? new Response('ERZA is stopping.', { status: 503 }) : app.fetch(req, env)), hostname: config.host, port: config.port }, (info) => {
  const url = `http://127.0.0.1:${info.port}`;
  console.log(`ERZA: ${url}  (data: ${config.dataDir})`);
  if (config.remoteHosts.length) console.log(`Remote access on for ${config.remoteHosts.join(', ')}${config.remoteUsers.length ? `, users ${config.remoteUsers.join(', ')}` : ', any signed-in tailnet user (set ACC_REMOTE_USERS to narrow it)'}${config.remoteFull ? ', high-risk changes allowed' : ''}.`);
  if (config.cliFull) {
    console.warn("ACC_CLI_FULL=1: the command line's token file can approve, change settings and pair a browser. Unset it in .env to limit that file to what the command line documents.");
    services.audit.record({ actor: 'app', area: 'access', action: 'command-line full access on', outcome: 'allowed' });
  }
  if (config.ownerChatOn) {
    console.warn('ACC_OWNER_CHAT=1: the paired Telegram account can talk with ERZA as in the Home chat; what it writes and the answers pass through Telegram.');
    services.audit.record({ actor: 'app', area: 'approvals', action: 'owner chat on', detail: 'talking with ERZA from Telegram is on', outcome: 'allowed' });
  }
  console.log(restartedAs ? 'Started again by an update or restart, in the background; stop it with npm run erza -- stop.' : 'Stop with Ctrl+C here, or npm run erza -- stop.');
  const pairing = () => `${url}${PAIR_PAGE}?code=${services.auth.issueCode().code}`;
  if (shell) {
    shell({ type: 'ready', url, pairing: pairing() });
    console.log('ERZA opens in its own window.');
  } else {
    const link = pairing();
    console.log(`Open ERZA in this browser (one use, expires in ${config.pairingTtlMs / 1000} seconds): ${link}`);
    if (!config.noOpen) openBrowser(link);
  }
  // The app went away without asking (killed, or uninstalled): stop rather than run on unseen.
  process.on('disconnect', () => { if (shell) void stop('the app closed'); });
  process.on('message', (message: ShellToServer) => {
    if (!shell) return;
    if (message.type === 'pair') shell({ type: 'pairing', pairing: pairing() });
    version.release?.receive(message);
    if (message.type === 'stop') {
      const busy = message.force ? null : busyMessage(sessions.list().filter((s) => isActiveSession(s.status)));
      if (busy) shell({ type: 'busy', message: busy });
      else void stop('the app quit');
    }
  });
  services.workflowRuns.triggers.startInbox(async () => (await (await app.request('/api/inbox', { headers: { host: `127.0.0.1:${info.port}`, [TOKEN_HEADER]: token } })).json()) as InboxResponse);
  if (config.notifyUrl) {
    // Read through the app itself, guard included, so it is the same inbox the page shows.
    const read = async () => (await (await app.request('/api/inbox', { headers: { host: `127.0.0.1:${info.port}`, [TOKEN_HEADER]: token } })).json()) as InboxResponse;
    notifier = new InboxNotifier({ read, tell: (note) => sendNote({ url: config.notifyUrl, format: config.notifyFormat, timeoutMs: config.notifyTimeoutMs }, note, egressFetch(config)), warn: (line) => console.warn(line), idleMs: config.notifyIdleCheckMs });
    services.events.on(() => notifier?.poke());
    notifier.start(config.notifyCheckMs);
    console.log(`Inbox notifications go to ${new URL(config.notifyUrl).host}.`);
  }
});
server.on('error', (error: NodeJS.ErrnoException) => {
  supervisor.stop();
  fail(error.code === 'EADDRINUSE' ? `port ${config.port} is already in use; set ACC_PORT in .env.` : error.message);
});

// One background task that throws must not take every running session down with the process.
process.on('unhandledRejection', (reason) => console.error(`A background task failed: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`));

process.on('SIGINT', () => void stop('Ctrl+C'));
process.on('SIGTERM', () => void stop('SIGTERM'));
// Closing the console window on Windows.
process.on('SIGHUP', () => void stop('window closed'));
