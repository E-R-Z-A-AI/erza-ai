import type { AgentEnv } from '../../server/src/features/sessions/providers/agent-env.ts';

export const passEnv: AgentEnv = (_runtime, _extra, source = process.env) => ({ ...source });
