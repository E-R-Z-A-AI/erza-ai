import fs from 'node:fs';
import path from 'node:path';
import type { CheckResult, CheckState } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { resolveExecutable } from '../../shared/executables.ts';
import { agyExe, builtinExe, cliCommand, geminiExe, grokExe } from '../../shared/cli-binary.ts';

export interface Probe { found: boolean; code: number | null; out: string }
export type Run = (command: string, args: string[]) => Promise<Probe>;

// What to run when a program is missing, by its tool or runtime id; also shown beside it in the rail.
export const INSTALL = {
  pwsh: 'Install PowerShell 7: winget install Microsoft.PowerShell',
  git: 'Install Git: winget install Git.Git',
  claude: 'Install Claude Code: npm install -g @anthropic-ai/claude-code, then sign in: claude auth login',
  codex: 'Install Codex: npm install -g @openai/codex, then sign in: codex login',
  gemini: 'Install Gemini CLI: npm install -g @google/gemini-cli, then sign in once by running gemini, or set GEMINI_API_KEY',
  agy: 'Install Antigravity CLI from antigravity.google (the successor to Gemini CLI), then sign in once by running agy',
  grok: 'Install Grok Build: npm install -g @xai-official/grok, then grok login, or set XAI_API_KEY',
  ollama: 'For local models: winget install Ollama.Ollama',
} as const;
export const installHint = (id: string): string | null => (INSTALL as Record<string, string>)[id] ?? null;

export const check = (id: string, label: string, state: CheckState, detail: string, fix: string | null = null): CheckResult => ({ id, label, state, detail, fix });

const MARK = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' } as const;
export const formatChecks = (checks: CheckResult[]) => checks.map((c) => `${MARK[c.state]}  ${c.label}: ${c.detail}${c.fix ? `\n      -> ${c.fix}` : ''}`).join('\n');

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? '';

// ">=22.18" against "26.1.0"; only the lower bound matters here.
export function meetsNode(range: string, version: string): boolean {
  const want = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(range);
  if (!want) return true;
  const have = version.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const w = Number(want[i + 1] ?? 0);
    if ((have[i] ?? 0) !== w) return (have[i] ?? 0) > w;
  }
  return true;
}

export function nodeCheck(root: string, version = process.versions.node): CheckResult {
  let range = '';
  try { range = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { engines?: { node?: string } }).engines?.node ?? ''; } catch { /* no engines field: any version */ }
  return meetsNode(range, version)
    ? check('node', 'Node.js', 'pass', `${version} (needs ${range || 'any'})`)
    : check('node', 'Node.js', 'fail', `${version} is older than ${range}`, 'Install a current Node.js: winget install OpenJS.NodeJS');
}

async function tool(run: Run, id: string, label: string, command: string, args: string[], fix: string, missing: CheckState = 'fail'): Promise<CheckResult> {
  const p = await run(command, args);
  if (!p.found) return check(id, label, missing, 'not installed', fix);
  if (p.code !== 0) return check(id, label, 'warn', `found, but it did not answer: ${firstLine(p.out)}`, fix);
  return check(id, label, 'pass', firstLine(p.out));
}

// Signed in is what makes a runtime usable; installed alone is a warning.
async function runtime(run: Run, id: string, label: string, exe: string | null, signedIn: (p: Probe) => boolean, statusArgs: string[], install: string, login: string): Promise<CheckResult> {
  if (!exe) return check(id, label, 'warn', 'not installed (not on PATH)', install);
  const version = await run(exe, ['--version']);
  if (!version.found) return check(id, label, 'warn', `not installed (looked at ${exe})`, install);
  const status = await run(exe, statusArgs);
  return signedIn(status)
    ? check(id, label, 'pass', `${firstLine(version.out)}, signed in`)
    : check(id, label, 'warn', `${firstLine(version.out)}, not signed in`, login);
}

// An optional runtime: found or not, never a failure; its sign-in is checked when a session starts.
function optionalRuntime(run: Run, id: string, label: string, exe: string | null, install: string): Promise<CheckResult> {
  if (!exe) return Promise.resolve(check(id, label, 'skip', 'not installed', install));
  const { command, args } = cliCommand(exe, ['--version']);
  return tool(run, id, label, command, args, install, 'skip');
}

export async function prerequisiteChecks(config: Config, root: string, run: Run): Promise<CheckResult[]> {
  const [pwsh, git, claude, codex, gemini, agy, grok, ollama, tailscale] = await Promise.all([
    tool(run, 'pwsh', 'PowerShell', config.pwsh, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], INSTALL.pwsh),
    tool(run, 'git', 'Git', config.git, ['--version'], INSTALL.git),
    runtime(run, 'claude', 'Claude Code CLI', resolveExecutable(config.claudePath, 'claude') ?? builtinExe('claude'), (p) => p.code === 0 && /"loggedIn":\s*true/.test(p.out), ['auth', 'status'],
      INSTALL.claude, 'Sign in: claude auth login'),
    runtime(run, 'codex', 'Codex CLI', resolveExecutable(config.codexPath, 'codex') ?? builtinExe('codex'), (p) => p.code === 0 && /logged in/i.test(p.out), ['login', 'status'],
      INSTALL.codex, 'Sign in: codex login'),
    optionalRuntime(run, 'gemini', 'Gemini CLI (optional)', geminiExe(config)(), INSTALL.gemini),
    optionalRuntime(run, 'agy', 'Antigravity CLI (optional)', agyExe(config)(), INSTALL.agy),
    optionalRuntime(run, 'grok', 'Grok Build (optional)', grokExe(config)(), INSTALL.grok),
    tool(run, 'ollama', 'Ollama (optional)', 'ollama', ['--version'], INSTALL.ollama, 'skip'),
    config.remoteHosts.length
      ? tool(run, 'tailscale', 'Tailscale', 'tailscale', ['version'], 'Remote access is set up, so it needs Tailscale (ACC_REMOTE_HOSTS): winget install Tailscale.Tailscale', 'warn')
      : Promise.resolve(check('tailscale', 'Tailscale (optional)', 'skip', 'remote access is off (ACC_REMOTE_HOSTS is empty)')),
  ]);
  if (pwsh.state === 'pass' && pwsh.detail.startsWith('5.')) pwsh.detail += ' (Windows PowerShell; PowerShell 7 is used once it is installed)';
  const agents = [claude, codex];
  // One signed-in runtime is enough; with none, nothing can run.
  if (!agents.some((a) => a.state === 'pass')) for (const a of agents) a.state = 'fail';
  const programs = config.services.map((s) => {
    const found = path.isAbsolute(s.command) ? fs.existsSync(s.command) : resolveExecutable(null, s.command) !== null;
    return found ? check(`service-${s.name}-program`, `${s.name} program`, 'pass', s.command)
      : check(`service-${s.name}-program`, `${s.name} program`, 'fail', `${s.command} was not found`, `Install it, or fix its start command in .env (ACC_SERVICE_${s.name.toUpperCase()}_CMD)`);
  });
  return [nodeCheck(root), pwsh, git, ...agents, gemini, agy, grok, ollama, tailscale, ...programs];
}
