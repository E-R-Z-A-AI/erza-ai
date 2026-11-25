import type { Actor, Scope, ScopeKind } from './types.ts';

export const LOCAL_INSTANCE = 'local';
export const LOCAL_OWNER = 'owner';
const PERSONAL: ScopeKind = 'personal';
export const PERSONAL_SCOPE: Scope = { kind: PERSONAL, id: LOCAL_OWNER };
export const localOwner = (): Actor => ({ id: LOCAL_OWNER, kind: 'person', instance: LOCAL_INSTANCE });
