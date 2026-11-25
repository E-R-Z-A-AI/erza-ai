import type { Context } from 'hono';
import { CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import { LOCAL_INSTANCE, localOwner } from './local.ts';
import type { Actor, Identity } from './types.ts';

// The guard has already checked the credential; this only says who it stands for.
export class LocalIdentity implements Identity {
  resolve(c: Context): Actor | null {
    const credential = c.get(CREDENTIAL_KEY) as Credential | undefined;
    if (!credential) return null;
    if (credential.kind === 'session') return { id: credential.sessionId, kind: 'agent', instance: LOCAL_INSTANCE };
    return localOwner();
  }
}
