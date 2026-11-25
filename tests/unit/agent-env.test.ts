import { describe, expect, it } from 'vitest';
import { agentEnvFrom } from '../../server/src/features/sessions/providers/agent-env.ts';
import { agentEnvConfig } from '../../server/src/shared/config/agent-env.ts';

const source = {
  PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', ACC_SESSION_SECRET: 's', ACC_DB_URL: 'd',
  GOOGLE_OAUTH_CLIENT_SECRET: 'c', DEEPSEEK_API_KEY: 'k',
};

describe('agent environment', () => {
  const agentEnv = agentEnvFrom(agentEnvConfig({}));

  it('gives claude its own key and the base, nothing of ERZA or other providers', () => {
    const env = agentEnv('claude', [], source);
    expect(env).toEqual({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'a' });
  });

  it('adds only the key a profile names', () => {
    expect(agentEnv('claude', ['DEEPSEEK_API_KEY'], source).DEEPSEEK_API_KEY).toBe('k');
    expect(agentEnv('codex', [], source).DEEPSEEK_API_KEY).toBeUndefined();
  });

  it('keeps each runtime to its own keys', () => {
    expect(Object.keys(agentEnv('codex', [], source)).sort()).toEqual(['HOME', 'OPENAI_API_KEY', 'PATH']);
    expect(agentEnv('acp', [], source)).toEqual({ PATH: '/bin', HOME: '/h' });
  });

  it('takes the key list from configuration', () => {
    const own = agentEnvFrom(agentEnvConfig({ ACC_AGENT_KEYS_GROK: 'MY_KEY' }));
    expect(own('grok', [], { PATH: 'p', MY_KEY: '1', XAI_API_KEY: '2' })).toEqual({ PATH: 'p', MY_KEY: '1' });
  });
});
