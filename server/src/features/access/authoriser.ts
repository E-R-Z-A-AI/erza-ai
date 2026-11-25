import { LOCAL_INSTANCE } from './local.ts';
import type { Actor, Authoriser, Decision } from './types.ts';

// Mirrors what sessionMayCall lets a session token reach: its own project tools and its own executor.
const AGENT_ACTIONS: readonly string[] = ['tools.call', 'executor.call'];

const decide = (allow: boolean, reason: string): Decision => ({ allow, reason, obligations: [] });

// One owner today; roles later change the rules here, not the callers.
export class OwnerAuthoriser implements Authoriser {
  can(actor: Actor, action: string): Decision {
    if (actor.instance !== LOCAL_INSTANCE) return decide(false, 'This actor belongs to another ERZA.');
    if (actor.kind === 'person') return decide(true, 'The local owner may do this.');
    if (actor.kind === 'agent') return AGENT_ACTIONS.includes(action) ? decide(true, 'A session may call its own tools.') : decide(false, `A session may not ${action}.`);
    return decide(false, `No grant exists for a ${actor.kind}.`);
  }
}
