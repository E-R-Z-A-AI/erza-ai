import type { AgentChoice, AgentProfile, SessionSummary } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { AccountCache } from './accounts.ts';
import { choicesOf } from './choices.ts';

export interface StateDeps { config: Config; profiles: () => Promise<AgentProfile[]>; sessions: () => SessionSummary[]; accounts: AccountCache; isLimit: (text: string) => boolean }

export function agentChoices({ config, profiles, sessions, accounts, isLimit }: StateDeps): () => Promise<AgentChoice[]> {
  return async () => {
    const listed = await profiles();
    await accounts.warm([...new Set(listed.filter((p) => p.builtin).map((p) => p.runtime))], config.autoAccountWaitMs);
    return choicesOf(listed, { account: (r) => accounts.get(r), sessions: sessions(), isLimit, now: new Date(), holdMs: config.autoLimitHoldMs, minContext: config.agentLocalMinContext });
  };
}
