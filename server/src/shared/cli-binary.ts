import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { findOnPath, resolveExecutable } from './executables.ts';
import type { Config } from './config.ts';

export interface CliSpec {
  configured: string | null;
  name: string;
  // npm's Windows shim is a .cmd that cannot start without a shell; the package's own script is run with node instead.
  npm?: { dir: string; entry: string };
  fallbacks?: string[];
}

const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };

export function resolveCli(spec: CliSpec): string | null {
  if (spec.configured) return spec.configured;
  const onPath = findOnPath(spec.name);
  if (onPath) return onPath;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const shim of [`${spec.name}.cmd`, spec.name]) {
      if (!spec.npm || !isFile(path.join(dir, shim))) continue;
      const script = path.join(dir, 'node_modules', spec.npm.dir, spec.npm.entry);
      if (isFile(script)) return script;
    }
  }
  return spec.fallbacks?.find(isFile) ?? null;
}

// A .js entry is started through the Node.js running ERZA; anything else is the program itself.
export function cliCommand(executable: string, args: string[]): { command: string; args: string[] } {
  return /\.m?js$/i.test(executable) ? { command: process.execPath, args: [executable, ...args] } : { command: executable, args };
}

export const grokHome = (): string => process.env.GROK_HOME || path.join(os.homedir(), '.grok');

export const geminiExe = (config: Config) => () => resolveCli({ configured: config.geminiPath, name: 'gemini', npm: { dir: path.join('@google', 'gemini-cli'), entry: path.join('bundle', 'gemini.js') } });
export const agyExe = (config: Config) => () => resolveCli({ configured: config.agyPath, name: 'agy', fallbacks: ['agy.exe', 'agy'].map((f) => path.join(os.homedir(), '.local', 'bin', f)) });
export const grokExe = (config: Config) => () => resolveCli({
  configured: config.grokPath, name: 'grok',
  npm: { dir: path.join('@xai-official', 'grok'), entry: path.join('bin', 'grok-bootstrap.js') },
  fallbacks: ['grok.exe', 'grok'].map((f) => path.join(grokHome(), 'bin', f)),
});

const BUILTIN = {
  claude: { pkg: '@anthropic-ai/claude-agent-sdk-win32-x64', file: ['claude.exe'] },
  codex: { pkg: '@openai/codex-win32-x64', file: ['vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe'] },
} as const;

// The copy an SDK carries, used when none is installed: a new person installs no agent program.
export function builtinExe(name: string): string | null {
  if (process.platform !== 'win32' || !Object.hasOwn(BUILTIN, name)) return null;
  try {
    const file = path.join(path.dirname(createRequire(import.meta.url).resolve(`${BUILTIN[name as keyof typeof BUILTIN].pkg}/package.json`)), ...BUILTIN[name as keyof typeof BUILTIN].file);
    return isFile(file) ? file : null;
  } catch { return null; }
}

// The one answer to "which program runs this agent": the configured or PATH copy, else the SDK's own.
export const agentProgram = (configured: string | null, name: string): string | null => resolveExecutable(configured, name) ?? builtinExe(name);
