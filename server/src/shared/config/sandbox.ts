import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_SANDBOX_MODES, AGENT_SANDBOX_SCOPES, type AgentSandboxMode, type AgentSandboxScope } from '../../../../contracts/api.ts';
import { choice, flag, int, list, note } from './parse.ts';

export interface SandboxConfig {
  agentSandbox: AgentSandboxMode;
  agentSandboxScope: AgentSandboxScope;
  agentSandboxUnattendedOptOut: boolean;
  agentSandboxUnattendedRequiredFrom: string;
  agentSandboxPwshDir: string;
  agentSandboxReadPaths: string[];
  agentSandboxWritePaths: string[];
  agentSandboxDenyPaths: string[];
  agentSandboxDenyTools: string[];
  agentSandboxPrivateNetwork: boolean;
  agentSandboxProbeMs: number;
  agentSandboxThreadpool: number;
  agentSandboxWindowsPowerShell: string;
  agentSandboxClaudeDir: string;
  agentSandboxDockerPaths: string[];
  agentSandboxToolchains: string[];
  agentSandboxRegistryMs: number;
  agentSandboxRegistryKeepMs: number;
  agentSandboxEnv: Record<string, string>;
  // Listed for reading; the sandbox leaves it out at a start while it holds feed passwords or push keys.
  agentSandboxNugetDir: string | null;
}

const SANDBOX_ENV_DEFAULT = 'UseSharedCompilation=false';

const win = process.platform === 'win32';

function day(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  note(name, 'text', fallback);
  const raw = env[name] || fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw))) throw new Error(`${name} must be a date like 2026-12-06, got '${raw}'`);
  return raw;
}
// NAME=VALUE items, comma or line separated; a name must be a plain identifier so nothing else can ride in it.
export function envPairs(name: string, raw: string): Record<string, string> {
  return Object.fromEntries(list(raw).map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(pair.slice(0, at))) throw new Error(`${name} must be NAME=value items, got '${pair}'`);
    return [pair.slice(0, at), pair.slice(at + 1)];
  }));
}

const present = (items: (string | undefined)[]) => items.filter((p): p is string => !!p && fs.existsSync(p));

const nugetDir = (env: NodeJS.ProcessEnv) => (win && env.APPDATA ? path.join(env.APPDATA, 'NuGet') : null);

// What a toolchain on this computer needs to run: the system, program folders and the user's own tool installs.
function defaultReadPaths(env: NodeJS.ProcessEnv, home: (...parts: string[]) => string): string[] {
  const local = env.LOCALAPPDATA, roaming = env.APPDATA;
  const tools = [home('.local'), home('.nuget'), home('.dotnet'), home('.cargo'), home('.rustup'), home('go'), home('.gradle'), home('.m2'), home('.bun'), home('scoop')];
  const system = win
    ? [env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData, home('.gitconfig'), roaming && path.join(roaming, 'npm'), roaming && path.join(roaming, 'Python'), roaming && path.join(roaming, 'nvm'), local && path.join(local, 'Programs', 'Python'), local && path.join(local, 'Python'), local && path.join(local, 'pnpm'), nugetDir(env) ?? undefined]
    : ['/usr', '/bin', '/lib', '/etc', home('.nvm'), home('.local', 'share', 'pnpm')];
  return present([...system, ...tools, home('.config', 'git')]);
}

// The runtime's own sign-in and settings, and the package caches an install writes to.
function defaultWritePaths(env: NodeJS.ProcessEnv, home: (...parts: string[]) => string): string[] {
  const local = env.LOCALAPPDATA, roaming = env.APPDATA;
  const caches = [home('.templateengine'), home('.nuget', 'packages'), home('.npm'), home('.cargo', 'registry'), home('.cargo', 'git'), home('go', 'pkg', 'mod')];
  const platform = win
    ? [local && path.join(local, 'NuGet', 'v3-cache'), local && path.join(local, 'NuGet', 'plugins-cache'), local && path.join(local, 'npm-cache'), roaming && path.join(roaming, 'npm-cache'), local && path.join(local, 'pip', 'Cache'), local && path.join(local, 'pnpm', 'store'), local && path.join(local, 'pnpm-cache'), local && path.join(local, 'Yarn', 'Cache'), local && path.join(local, 'Yarn', 'Berry', 'cache')]
    : [home('.cache', 'pip'), home('.cache', 'yarn'), home('.local', 'share', 'pnpm', 'store')];
  return [home('.claude'), ...present([...caches, ...platform])];
}

export function sandboxConfig(env: NodeJS.ProcessEnv): SandboxConfig {
  const userHome = (win ? env.USERPROFILE : env.HOME) || os.homedir();
  const home = (...parts: string[]) => path.join(userHome, ...parts);
  const extra = (name: string, defaults: string[]) => { note(name, 'text', null); return [...defaults, ...list(env[name])]; };
  note('ACC_AGENT_SANDBOX_DENY_TOOLS', 'text', null);
  note('ACC_AGENT_SANDBOX_DOCKER_PATHS', 'text', null);
  note('ACC_AGENT_SANDBOX_TOOLCHAINS', 'text', null);
  note('ACC_AGENT_SANDBOX_ENV', 'text', SANDBOX_ENV_DEFAULT);
  return {
    agentSandbox: choice(env, 'ACC_AGENT_SANDBOX', AGENT_SANDBOX_MODES, 'preferred'),
    agentSandboxScope: choice(env, 'ACC_AGENT_SANDBOX_SCOPE', AGENT_SANDBOX_SCOPES, 'risky'),
    agentSandboxUnattendedOptOut: flag(env, 'ACC_AGENT_SANDBOX_UNATTENDED_OPTOUT', false),
    agentSandboxUnattendedRequiredFrom: day(env, 'ACC_AGENT_SANDBOX_UNATTENDED_REQUIRED_FROM', '2026-12-06'),
    agentSandboxPwshDir: env.ACC_AGENT_SANDBOX_PWSH_DIR ?? path.join(env.ProgramFiles ?? 'C:/Program Files', 'PowerShell', '7'),
    agentSandboxWindowsPowerShell: env.ACC_AGENT_SANDBOX_WINDOWS_POWERSHELL ?? path.join(env.SystemRoot ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    agentSandboxReadPaths: extra('ACC_AGENT_SANDBOX_READ_PATHS', defaultReadPaths(env, home)),
    agentSandboxWritePaths: extra('ACC_AGENT_SANDBOX_WRITE_PATHS', defaultWritePaths(env, home)),
    agentSandboxDenyPaths: extra('ACC_AGENT_SANDBOX_DENY_PATHS', []),
    agentSandboxDenyTools: env.ACC_AGENT_SANDBOX_DENY_TOOLS === undefined ? (win ? ['Bash'] : []) : list(env.ACC_AGENT_SANDBOX_DENY_TOOLS),
    agentSandboxPrivateNetwork: flag(env, 'ACC_AGENT_SANDBOX_PRIVATE_NETWORK', false),
    agentSandboxProbeMs: int(env, 'ACC_AGENT_SANDBOX_PROBE_MS', 60_000),
    agentSandboxThreadpool: Math.min(int(env, 'ACC_AGENT_SANDBOX_THREADPOOL', 128, 4), 1024),
    agentSandboxClaudeDir: env.ACC_CLAUDE_USER_DIR || env.CLAUDE_CONFIG_DIR || home('.claude'),
    // Granted only to a project the person opened Docker for.
    agentSandboxDockerPaths: env.ACC_AGENT_SANDBOX_DOCKER_PATHS === undefined ? [win ? String.raw`\\.\pipe\docker_engine` : '/var/run/docker.sock'] : list(env.ACC_AGENT_SANDBOX_DOCKER_PATHS),
    agentSandboxToolchains: env.ACC_AGENT_SANDBOX_TOOLCHAINS === undefined ? ['node', 'npm', 'npx', 'python', 'py', 'pip', 'dotnet', 'git', 'pwsh'] : list(env.ACC_AGENT_SANDBOX_TOOLCHAINS),
    agentSandboxRegistryMs: int(env, 'ACC_AGENT_SANDBOX_REGISTRY_MS', 5_000),
    agentSandboxRegistryKeepMs: int(env, 'ACC_AGENT_SANDBOX_REGISTRY_KEEP_MS', 600_000),
    agentSandboxEnv: envPairs('ACC_AGENT_SANDBOX_ENV', env.ACC_AGENT_SANDBOX_ENV ?? SANDBOX_ENV_DEFAULT),
    agentSandboxNugetDir: nugetDir(env),
  };
}
