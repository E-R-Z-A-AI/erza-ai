import type { ToolInfo, ToolStatus } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import type { ProviderAdapter } from '../sessions/index.ts';
import { builtinExe, cliCommand } from '../../shared/cli-binary.ts';

async function version(program: string, given: string[], config: Config): Promise<ToolInfo> {
  const { command, args } = cliCommand(program, given);
  const result = await runProcess(command, args, { cwd: process.cwd(), timeoutMs: config.probeTimeoutMs, outputLimitChars: config.listOutputChars });
  if (result.outcome === 'not-found') return { found: false, path: null, version: null };
  if (result.exitCode !== 0) return { found: true, path: command, version: null, error: (result.stderr || result.error || `exit ${result.exitCode}`).trim().slice(0, 300) };
  return { found: true, path: command, version: result.stdout.trim().split(/\r?\n/)[0] };
}

export interface Toolchain { tools: ToolStatus[]; providers: Record<string, ToolInfo>; checkedAt: string }

const MISSING: ToolInfo = { found: false, path: null, version: null };

export async function detectToolchain(config: Config, adapters: ProviderAdapter[]): Promise<Toolchain> {
  const [pwsh, git, ...runtimes] = await Promise.all([
    version(config.pwsh, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], config),
    version(config.git, ['--version'], config),
    ...adapters.map((a) => { const exe = a.executable() ?? builtinExe(a.descriptor.id); return exe ? version(exe, ['--version'], config) : Promise.resolve(MISSING); }),
  ]);
  return {
    tools: [{ id: 'pwsh', label: 'PowerShell', ...pwsh }, { id: 'git', label: 'Git', ...git }],
    providers: Object.fromEntries(adapters.map((a, i) => [a.descriptor.id, runtimes[i]])),
    checkedAt: new Date().toISOString(),
  };
}

// Version probes start processes; the rail asks for them on every load, so they are reused for a while.
export function cachedToolchain(config: Config, adapters: () => ProviderAdapter[]): () => Promise<Toolchain> {
  let cached: { at: number; value: Promise<Toolchain> } | null = null;
  return () => {
    if (!cached || Date.now() - cached.at > config.toolchainCacheMs) cached = { at: Date.now(), value: detectToolchain(config, adapters()) };
    return cached.value;
  };
}
