import { AUTO_AGENT, type NewChatDefaults, type ProviderMode } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';

// The modes of an agent by its id, or of the first runtime for null; null when no such agent exists.
export type ModesOf = (agent: string | null) => ProviderMode[] | null;

// A saved mode the agent does not have falls back to the agent's own default, so a changed agent never inherits a bypass.
export function newChatDefaults(config: Pick<Config, 'defaultAgent' | 'defaultMode' | 'routingMode'>, modesOf: ModesOf): NewChatDefaults {
  // With routing on, an unset default goes to Auto so the runtime's own default model never decides silently.
  if (config.defaultAgent === AUTO_AGENT || (!config.defaultAgent && !config.defaultMode && config.routingMode === 'on')) return { agent: AUTO_AGENT, mode: null, dangerous: false, fallback: null };
  const agent = config.defaultAgent || null;
  const modes = modesOf(agent);
  if (!modes) return { agent: null, mode: null, dangerous: false, fallback: agent ? `The agent saved for new chats (${agent}) is not available now, so the first runtime is used.` : null };
  const mode = modes.find((m) => m.value === config.defaultMode) ?? null;
  const fallback = config.defaultMode && !mode ? `The permission mode saved for new chats (${config.defaultMode}) is not one this agent has, so it starts in its own default.` : null;
  return { agent, mode: mode?.value ?? null, dangerous: mode?.dangerous === true, fallback };
}
