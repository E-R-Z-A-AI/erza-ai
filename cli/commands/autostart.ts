import fs from 'node:fs';
import path from 'node:path';
import { LOGIN_ITEM } from '../../contracts/desktop.ts';
import { autostartScript, REPO_ROOT, type AutostartAction } from '../../server/src/features/lifecycle/local.ts';
import { runProcess } from '../../server/src/shared/process.ts';
import { CliError } from '../api.ts';
import { UsageError, type Command } from '../context.ts';

const SAID: Record<string, string> = {
  registered: 'ERZA now starts when you sign in to Windows, in a minimised window. Turn it off with: npm run erza -- autostart off',
  removed: 'ERZA no longer starts when you sign in.',
  absent: 'Autostart was already off.',
};

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

// The installed app runs this command line on resources/node/node.exe, beside ERZA.exe; null in a checkout.
export function installedApp(execPath = process.execPath): string | null {
  const resources = path.dirname(path.dirname(execPath));
  const exe = path.join(path.dirname(resources), 'ERZA.exe');
  return path.basename(resources).toLowerCase() === 'resources' && fs.existsSync(exe) ? exe : null;
}

// The same value the app's own "Start with Windows" writes, so one start route exists, never two.
export const loginItemArgs = (action: AutostartAction, exe: string): string[] => action === 'on'
  ? ['add', RUN_KEY, '/v', LOGIN_ITEM.name, '/t', 'REG_SZ', '/d', `"${exe}" ${LOGIN_ITEM.args.join(' ')}`, '/f']
  : action === 'off' ? ['delete', RUN_KEY, '/v', LOGIN_ITEM.name, '/f'] : ['query', RUN_KEY, '/v', LOGIN_ITEM.name];

export const autostart: Command = async ({ api, args, emit }) => {
  const action = args[0] as AutostartAction;
  if (!['on', 'off', 'status'].includes(action)) throw new UsageError('Say autostart on, off or status.');
  const app = process.platform === 'win32' ? installedApp() : null;
  if (app) {
    const r = await runProcess('reg', loginItemArgs(action, app), { cwd: path.dirname(app), timeoutMs: api.config.probeTimeoutMs, outputLimitChars: api.config.listOutputChars });
    const ok = r.outcome === 'exited' && r.exitCode === 0;
    if (action === 'status') { emit({ action, result: ok ? 'on' : 'off' }, `Autostart is ${ok ? 'on' : 'off'} (the ERZA app starts when you sign in).`); return 0; }
    if (!ok && action === 'on') throw new CliError(`Windows refused the login item: ${(r.stderr || r.error || '').trim().split(/\r?\n/)[0]}`);
    emit({ action, result: action === 'on' ? 'registered' : ok ? 'removed' : 'absent' }, action === 'on' ? 'The ERZA app now starts, hidden beside the clock, when you sign in.' : ok ? SAID.removed : SAID.absent);
    return 0;
  }
  if (process.platform !== 'win32') throw new CliError(`Autostart is set up only on Windows. Here, add "npm start" in ${REPO_ROOT} to your desktop's startup applications.`);
  // npm sets npm_execpath, so the task runs the same npm with the same Node, whatever PATH holds at sign-in.
  const script = autostartScript(action, { taskName: api.config.autostartTaskName, root: REPO_ROOT, node: process.execPath, npmCli: process.env.npm_execpath ?? null });
  const r = await runProcess(api.config.pwsh, ['-NoProfile', '-NonInteractive', '-Command', script], { cwd: REPO_ROOT, timeoutMs: api.config.probeTimeoutMs, outputLimitChars: api.config.listOutputChars });
  const out = r.stdout.trim();
  if (r.outcome !== 'exited' || r.exitCode !== 0) throw new CliError(`Task Scheduler refused: ${(r.stderr || r.error || out).trim().split(/\r?\n/)[0]}`);
  emit({ action, result: out }, action === 'status' ? `Autostart is ${out} (task "${api.config.autostartTaskName}").` : SAID[out] ?? out);
  return 0;
};
