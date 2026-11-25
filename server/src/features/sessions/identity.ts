import type { SessionRecord } from '../../../../contracts/api.ts';

// The Agent Harness Kit's identity contract: which agent, model, session and team lead is acting. The kit records these
// in task claims, accept evidence and verification runs. Names only, never a credential. All four are always set, empty
// when unknown, so a session never inherits the identity of whatever started ERZA itself.
export function harnessIdentityEnv(r: Pick<SessionRecord, 'id' | 'provider' | 'model' | 'profileId' | 'parentId'>): Record<string, string> {
  return {
    HARNESS_AGENT: r.profileId ?? r.provider,
    HARNESS_SESSION: r.id,
    HARNESS_MODEL: r.model ?? '',
    HARNESS_PARENT: r.parentId ?? '',
  };
}
