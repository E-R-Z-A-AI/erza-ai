import { randomUUID } from 'node:crypto';
import type { ProviderDescriptor } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { ProjectRecord } from '../projects/index.ts';
import type { McpLaunch, SessionChoice, SessionExtras } from '../sessions/index.ts';
import { EXECUTOR_SESSION_ENV } from './contract.ts';

type Extras = (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;

export { EXECUTOR_SESSION_ENV };
export const EXECUTOR_RUNTIME = 'claude';

export const executorToolsSpec = (config: Config, sessionId: string): McpLaunch => ({
  name: 'erza-executor', transport: 'stdio', command: config.nodePath, args: [config.executorToolsServer],
  env: { ACC_HOST: config.host, ACC_PORT: String(config.port), ACC_DATA_DIR: config.dataDir, [EXECUTOR_SESSION_ENV]: sessionId },
  toolRules: { run_command: 'allow', write_file: 'allow', edit_file: 'allow' },
  hides: config.executorHideTools, alwaysLoad: true,
});

// No worktree is not a reason to run on the real folder: the session starts without one and the executor refuses its actions.
async function isolated(extras: Extras, project: ProjectRecord, provider: ProviderDescriptor | null, choice: SessionChoice): Promise<SessionExtras> {
  if (choice.isolate) return extras(project, provider, choice);
  const name = (choice.prompt ?? project.name).split('\n')[0].trim();
  try { return await extras(project, provider, { ...choice, isolate: { name } }); } catch { return extras(project, provider, choice); }
}

// An unattended Claude session, with the executor on, gets ERZA's tools in place of Bash and the file writers.
// Anything else is passed through untouched.
export function withExecutor(config: Config, extras: Extras): Extras {
  return async (project, provider, choice = {}) => {
    if (!config.executorUnattended || !choice.unattended || provider?.id !== EXECUTOR_RUNTIME) return extras(project, provider, choice);
    const given = await isolated(extras, project, provider, choice);
    const id = given.id ?? randomUUID();
    return { ...given, id, mcp: [...(given.mcp ?? []), executorToolsSpec(config, id)] };
  };
}
