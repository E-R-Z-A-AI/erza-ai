import type { CheckResult, CheckState, DownloadOffer, Need, SandboxStatus, SetupRow } from '../../../../contracts/api.ts';
import { installOffer } from './installers.ts';

export const COMPUTER_ROWS = ['windows', 'disk', 'git', 'pwsh', 'isolation', 'docker', 'ollama', 'winget'] as const;
export const AGENT_ROWS = ['claude', 'codex', 'gemini', 'agy', 'grok'] as const;
export const ROW_IDS = [...COMPUTER_ROWS, ...AGENT_ROWS] as const;

const LABELS: Record<(typeof ROW_IDS)[number], string> = {
  windows: 'Windows', disk: 'Free disk space', git: 'Git', pwsh: 'PowerShell 7', isolation: 'Windows isolation', docker: 'Docker', ollama: 'Ollama', winget: 'winget',
  claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', agy: 'Antigravity CLI', grok: 'Grok Build',
};

export interface Probe { found: boolean; detail: string }
export interface RowInputs {
  checks: CheckResult[];
  sandbox: SandboxStatus;
  // null off Windows.
  windowsBuild: number | null;
  minWindowsBuild: number;
  winget: Probe;
  pwsh7: Probe;
  // ACC_SETUP_WINGET on, and winget answered.
  wingetOn: boolean;
  // The exact sign-in command line per runtime, or null when no copy of it was found.
  signIn: Partial<Record<'claude' | 'codex', string | null>>;
  // The copy-only install line for an agent setup does not install.
  hint: (id: string) => string | null;
  // The pinned package that brings a missing agent program, or null.
  download: (id: string) => DownloadOffer | null;
  // The agent is switched off in settings, so no session can use it whatever is installed.
  off: (id: string) => boolean;
}

const row = (id: (typeof ROW_IDS)[number], need: Need, state: CheckState, detail: string, install: SetupRow['install'] = null, extra: Partial<SetupRow> = {}): SetupRow =>
  ({ id, label: LABELS[id], need, state, detail, install, signIn: null, hint: null, download: null, off: false, ...extra });

const found = (checks: CheckResult[], id: string) => checks.find((c) => c.id === id) ?? { state: 'skip' as const, detail: 'not checked' };
// A missing recommended program is amber, never red: setup goes on without it.
const amber = (state: CheckState): CheckState => (state === 'fail' ? 'warn' : state);
// An optional program is green when there and grey when not.
const greyed = (state: CheckState): CheckState => (state === 'pass' ? 'pass' : 'skip');

export function computerRows(i: RowInputs): SetupRow[] {
  const offer = (id: string) => installOffer(id, i.wingetOn);
  const disk = found(i.checks, 'disk');
  const git = found(i.checks, 'git');
  const pwsh = found(i.checks, 'pwsh');
  const docker = found(i.checks, 'sandbox');
  const ollama = found(i.checks, 'ollama');
  const runtimes = [i.sandbox.claude, i.sandbox.codex];
  const isolated = i.sandbox.mode !== 'off' && runtimes.some((r) => r.available);
  return [
    i.windowsBuild === null ? row('windows', 'required', 'skip', `not Windows (${process.platform})`)
      : row('windows', 'required', i.windowsBuild >= i.minWindowsBuild ? 'pass' : 'warn', `build ${i.windowsBuild}`, i.windowsBuild >= i.minWindowsBuild ? null : offer('windows')),
    row('disk', 'required', amber(disk.state), disk.detail),
    row('git', 'recommended', amber(git.state), git.detail, git.state === 'pass' ? null : offer('git')),
    i.pwsh7.found ? row('pwsh', 'recommended', 'pass', i.pwsh7.detail) : row('pwsh', 'recommended', 'warn', pwsh.state === 'pass' ? pwsh.detail : 'not found', offer('pwsh')),
    row('isolation', 'recommended', isolated ? 'pass' : 'warn', i.sandbox.mode === 'off' ? 'ACC_AGENT_SANDBOX is off' : [...new Set(runtimes.map((r) => r.reason).filter(Boolean))].join(' ')),
    row('docker', 'optional', greyed(docker.state), docker.detail, docker.state === 'pass' ? null : offer('docker')),
    row('ollama', 'optional', greyed(ollama.state), ollama.detail, ollama.state === 'pass' ? null : offer('ollama')),
    row('winget', 'optional', i.winget.found ? 'pass' : 'skip', i.winget.detail, i.winget.found ? null : offer('winget')),
  ];
}

// pass: signed in. warn: there, not signed in. fail: no copy found.
export function agentRows(i: RowInputs): SetupRow[] {
  const main = (['claude', 'codex'] as const).map((id) => {
    const check = found(i.checks, id);
    const signIn = i.signIn[id] ?? null;
    const absent = /^not (found|installed)/.test(check.detail);
    const state: CheckState = check.state === 'pass' ? 'pass' : signIn && !absent ? 'warn' : 'fail';
    return row(id, 'recommended', state, check.detail, installOffer(id, i.wingetOn), { signIn: state === 'warn' ? signIn : null, download: state === 'fail' ? i.download(id) : null });
  });
  const more = (['gemini', 'agy', 'grok'] as const).map((id) => {
    const check = found(i.checks, id);
    if (i.off(id)) return row(id, 'optional', 'skip', check.detail, null, { off: true });
    return row(id, 'optional', greyed(check.state), check.detail, null, { hint: check.state === 'pass' ? null : i.hint(id) });
  });
  return [...main, ...more];
}

// "10.0.26300" -> 26300.
export const windowsBuild = (release: string): number | null => {
  const build = Number(release.split('.')[2]);
  return Number.isInteger(build) ? build : null;
};
