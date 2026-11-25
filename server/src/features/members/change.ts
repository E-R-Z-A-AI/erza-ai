import type { Actor } from '../access/index.ts';
import { ROLES, roleRank, type Role } from './roles.ts';

export interface RoleChange {
  actor: Actor; actorRole: Role | null;
  current: Role | null;
  // null removes the person from the project.
  next: Role | null;
  owners: number;
}
export type ChangeVerdict = { ok: true } | { ok: false; status: 403 | 404 | 409; reason: string };

export function mayChangeRole(c: RoleChange): ChangeVerdict {
  if (c.actor.kind !== 'person') return { ok: false, status: 403, reason: 'Only a person may change who belongs to a project.' };
  // A non-member learns nothing about the project, not even that it exists.
  if (c.actorRole === null) return { ok: false, status: 404, reason: 'No such project.' };
  if (c.actorRole !== 'owner') return { ok: false, status: 403, reason: 'Only an owner changes members and roles.' };
  if (c.next !== null && !ROLES.includes(c.next)) return { ok: false, status: 403, reason: `'${String(c.next)}' is not a role.` };
  if (c.next !== null && roleRank(c.next) > roleRank(c.actorRole)) return { ok: false, status: 403, reason: 'Nobody can grant a role above their own.' };
  if (c.current === 'owner' && c.next !== 'owner' && c.owners <= 1) return { ok: false, status: 409, reason: 'A project keeps at least one owner; add another owner first.' };
  return { ok: true };
}

export const mayEditCeiling = (actor: Actor, actorRole: Role | null): boolean => actor.kind === 'person' && actorRole === 'owner';
