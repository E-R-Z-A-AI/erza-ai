import type { PolicyPatch, RoutingPolicySaveResponse, TaskKind, WorkSize } from '../../../../contracts/api.ts';
import { api, ApiError } from '../../shared/api.ts';

export const POLICY_PATH = '/api/routing/policy';

export interface PolicyChange { table?: { kind: TaskKind; size: WorkSize; tier: string }; floor?: { kind: TaskKind; tier: string }; rule?: { id: string; on: boolean } }

export function mergePatch(current: PolicyPatch, change: PolicyChange): PolicyPatch {
  const next: PolicyPatch = { ...current };
  if (change.table) next.table = { ...current.table, [change.table.kind]: { ...current.table?.[change.table.kind], [change.table.size]: change.table.tier } };
  if (change.floor) next.kinds = { ...current.kinds, [change.floor.kind]: { ...current.kinds?.[change.floor.kind], floor: change.floor.tier } };
  if (change.rule) next.rules = [...(current.rules ?? []).filter((r) => r.id !== change.rule!.id), { id: change.rule.id, on: change.rule.on }];
  return next;
}

export class NeedsConfirm extends Error { readonly loosened: string[]; constructor(message: string, loosened: string[]) { super(message); this.loosened = loosened; } }

export async function savePatch(patch: PolicyPatch, confirm: boolean): Promise<RoutingPolicySaveResponse> {
  try {
    return await api<RoutingPolicySaveResponse>(`${POLICY_PATH}/settings`, { method: 'PUT', body: { patch, confirm } });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'loosen') throw new NeedsConfirm(e.message, []);
    throw e;
  }
}
