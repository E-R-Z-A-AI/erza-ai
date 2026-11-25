import fs from 'node:fs';
import path from 'node:path';
import type { UserHarnessPart } from '../../../../contracts/api.ts';
import { USER_LEVEL_ENV, type Config } from '../../shared/config.ts';

export type ServerState = UserHarnessPart | 'foreign';

const same = (a: unknown, b: string) => typeof a === 'string' && (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

// Next to the built-in tools server: the same bridge client, read-only and without a project.
export const userToolsServer = (config: Config): string => path.join(path.dirname(config.erzaToolsServer), 'user-tools.ts');

export const serverEnv = (config: Config): Record<string, string> => ({ ACC_HOST: config.host, ACC_PORT: String(config.port), ACC_DATA_DIR: config.dataDir, [USER_LEVEL_ENV]: '1' });

export const addArgs = (config: Config, scope: 'user' | 'local' = 'user'): string[] => [
  'mcp', 'add', config.userMcpName, '--scope', scope,
  ...Object.entries(serverEnv(config)).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
  '--', config.nodePath, userToolsServer(config),
];

export const removeArgs = (config: Config, scope: 'user' | 'local' = 'user'): string[] => ['mcp', 'remove', config.userMcpName, '--scope', scope];

const key = (dir: string) => { const k = path.resolve(dir).replaceAll('\\', '/'); return process.platform === 'win32' ? k.toLowerCase() : k; };

// Read from Claude Code's own file, never written to: the CLI does the writing. folder: a local-scope entry, which
// Claude Code keeps under the folder it was added from.
export function serverState(config: Config, folder?: string): ServerState {
  let entry: unknown;
  try {
    const file = JSON.parse(fs.readFileSync(config.claudeConfigPath, 'utf8')) as { mcpServers?: Record<string, unknown>; projects?: Record<string, { mcpServers?: Record<string, unknown> }> };
    entry = folder === undefined ? file.mcpServers?.[config.userMcpName]
      : Object.entries(file.projects ?? {}).find(([dir]) => key(dir) === key(folder))?.[1]?.mcpServers?.[config.userMcpName];
  } catch { return 'absent'; }
  if (!entry || typeof entry !== 'object') return 'absent';
  const { command, args, env } = entry as { command?: unknown; args?: unknown; env?: Record<string, unknown> };
  if (env?.[USER_LEVEL_ENV] !== '1') return 'foreign';
  const expected = serverEnv(config);
  const envOk = Object.entries(expected).every(([k, v]) => env[k] === v);
  return same(command, config.nodePath) && Array.isArray(args) && same(args[0], userToolsServer(config)) && envOk ? 'present' : 'changed';
}
