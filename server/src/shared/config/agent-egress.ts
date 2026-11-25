import type { AgentKeyRuntime } from './agent-env.ts';
import { list, note } from './parse.ts';

export interface AgentEgressConfig {
  agentEgressBaseline: string[];
  agentEgressRuntimeHosts: Record<AgentKeyRuntime, string[]>;
  agentEgressNoProxy: string[];
}

const HOSTS: Record<AgentKeyRuntime, string> = {
  claude: 'api.anthropic.com',
  codex: 'api.openai.com,chatgpt.com,auth.openai.com',
  gemini: 'generativelanguage.googleapis.com,cloudcode-pa.googleapis.com,oauth2.googleapis.com',
  grok: 'api.x.ai',
  agy: 'generativelanguage.googleapis.com,cloudcode-pa.googleapis.com,oauth2.googleapis.com',
  acp: '',
};

const hosts = (env: NodeJS.ProcessEnv, name: string, fallback: string): string[] => {
  note(name, 'text', fallback);
  return list(env[name] ?? fallback).map((h) => h.toLowerCase());
};

export function agentEgressConfig(env: NodeJS.ProcessEnv): AgentEgressConfig {
  return {
    agentEgressBaseline: hosts(env, 'ACC_AGENT_EGRESS_BASELINE', ''),
    agentEgressRuntimeHosts: {
      claude: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_CLAUDE', HOSTS.claude),
      codex: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_CODEX', HOSTS.codex),
      gemini: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_GEMINI', HOSTS.gemini),
      grok: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_GROK', HOSTS.grok),
      agy: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_AGY', HOSTS.agy),
      acp: hosts(env, 'ACC_AGENT_EGRESS_HOSTS_ACP', HOSTS.acp),
    },
    agentEgressNoProxy: hosts(env, 'ACC_AGENT_EGRESS_NO_PROXY', 'localhost,127.0.0.1,::1'),
  };
}
