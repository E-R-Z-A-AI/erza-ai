import type { Config } from '../../../shared/config.ts';
import type { AgentKeyRuntime } from '../../../shared/config/agent-env.ts';

export type AgentEnv = (runtime: AgentKeyRuntime, extraKeys?: Array<string | undefined>, source?: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;

export function agentEnvFrom(config: Pick<Config, 'agentEnvBase' | 'agentEnvKeys'>): AgentEnv {
  return (runtime, extraKeys = [], source = process.env) => {
    const wanted = new Set([...config.agentEnvBase, ...config.agentEnvKeys[runtime], ...extraKeys.filter((k): k is string => !!k)].map((n) => n.toUpperCase()));
    return Object.fromEntries(Object.entries(source).filter(([name, value]) => value !== undefined && wanted.has(name.toUpperCase())));
  };
}
