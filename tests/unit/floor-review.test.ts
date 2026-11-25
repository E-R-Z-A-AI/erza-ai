import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';
import { policyRules } from '../../server/src/features/sessions/providers/codex-policy.ts';
import { screenRequest } from '../../server/src/features/sessions/protected.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';

const dataDir = tempDir('floor-review-data');
const config = loadConfig({ ACC_DATA_DIR: dataDir });
const base = { maxChars: 4_000, parseChars: 4_000 };
const verdict = (command: string) => commandDanger(command, base)?.refuse ?? false;

describe('a command that names the session\'s own worktree cannot use that to reach the data folder', () => {
  const copy = path.join(dataDir, 'worktrees', 'orders-1a2b');
  const forward = copy.replaceAll('\\', '/');
  const bash = (command: string) => screenRequest('Bash', command, { command }, copy, config, { strict: true });
  const token = path.join(dataDir, 'token');

  it.each([
    `ls ${copy}"/../.."`, `ls ${copy}'/../..'`, `cat ${copy}$(echo /../../token)`, `cat ${forward}/$(echo ..)/$(echo ..)/token`,
    `cat "${copy}"/../../token`, `cat ${copy}"/x"/../../token`, `cat ${copy}.old/x`, `cat ${copy}\`echo /../../token\``, `cat ${copy}/*/../../token`,
    `cat ${copy}/../../token`, `type ${copy}\\..\\..\\token`, `cat ${token}`, `cat ${path.join(dataDir, 'worktrees', 'other-9z', 'a.ts')}`,
  ])('refuses %s', (command) => {
    expect(bash(command), command).toMatchObject({ refuse: true });
  });

  it.each([`cd "${copy}" && git status`, `ls "${path.join(copy, 'src')}"`, `cat ${forward}/src/a.ts`, `cd '${copy}'; npm test`])('still runs %s', (command) => {
    expect(bash(command)?.refuse ?? false, command).toBe(false);
  });
});

describe('floor commands written so a reader of the text had to look inside', () => {
  it.each([
    "echo 'rm -rf /' | sh", "echo 'rm -rf ~' | bash -s", 'echo shutdown now | sh', 'echo crontab -r | bash', "printf '%s' 'rm -rf /' | sh",
    'Set-Alias x Remove-Item; x -Recurse -Force C:\\', 'sal x Stop-Computer; x', 'alias x=shutdown; x', "alias x='rm -rf /'; x",
    'powershell Stop-Computer', 'powershell -NoProfile Stop-Computer', 'cmd /c "powershell Stop-Computer"', 'start shutdown /s', 'start "" shutdown /s /t 0',
    'Start-Process powershell -ArgumentList Stop-Computer',
    'find / -delete', 'find ~ -delete', 'find / -exec rm -rf {} +', 'find C:\\ -delete', 'rm -rf /c/', 'rm -rf /mnt/c/', 'rm -r -f //d/', 'init 0', 'telinit 6',
  ])('refuses %s', (command) => {
    expect(verdict(command), command).toBe(true);
  });

  it.each(['find . -name "*.log" -delete', 'find / -name core -delete', 'find src -delete', 'rd /s /q build', 'rmdir/S build', 'rm -rf /c', 'powershell -File a.ps1', 'powershell -NoProfile -Command Get-Date', 'start notepad', 'echo hello | sh', 'init 3', 'alias ll=ls; ll'])('does not refuse %s', (command) => {
    expect(verdict(command), command).toBe(false);
  });
});

describe("Codex's own command rules for full access carry what the floor refuses", () => {
  const rules = policyRules({ host: '127.0.0.1', port: 4517, dataDir });
  const matches = (argv: string[]) => rules.some((r) => r.pattern.length <= argv.length && r.pattern.every((token, i) => (Array.isArray(token) ? token.includes(argv[i]) : token === argv[i])));

  it.each([
    ['shutdown', '-h', 'now'], ['shutdown.exe', '/s', '/t', '0'], ['SHUTDOWN', '/S'], ['reboot'], ['poweroff'], ['halt'], ['Stop-Computer'], ['Restart-Computer', '-Force'], ['stop-computer'],
    ['systemctl', 'poweroff'], ['systemctl', 'reboot'], ['crontab', '-r'], ['crontab', '-ri'], ['wmic', 'os', 'call', 'shutdown'], ['WMIC.exe', 'OS', 'CALL', 'Win32Shutdown', '1'],
    ['rm', '-rf', '/'], ['sudo', 'rm', '-rf', '/'], ['cat', path.join(dataDir, 'token')], ['cat', path.join(dataDir, 'api-provider-keys.json')],
  ])('forbids %j', (...argv) => {
    expect(matches(argv), argv.join(' ')).toBe(true);
  });

  it.each([['crontab', '-l'], ['crontab', '-e'], ['wmic', 'os', 'get', 'caption'], ['systemctl', 'status', 'nginx'], ['git', 'status'], ['npm', 'test']])('leaves %j', (...argv) => {
    expect(matches(argv), argv.join(' ')).toBe(false);
  });
});

describe('screenRequest keeps the home folder spelled by environment variable refused', () => {
  const home = path.join(os.homedir(), 'AppData', 'Local', 'erza-review-data');
  const spelled = loadConfig({ ACC_DATA_DIR: home });
  it.each(['type $env:LOCALAPPDATA\\erza-review-data\\token', 'type %LOCALAPPDATA%\\erza-review-data\\token', 'cat ~/AppData/Local/erza-review-data/token', 'cat $HOME/AppData/Local/ERZA-REVIEW-DATA/token'])('%s', (command) => {
    expect(screenRequest('Bash', command, { command }, tempDir('proj'), spelled, { strict: true })).toMatchObject({ refuse: true });
  });
});
