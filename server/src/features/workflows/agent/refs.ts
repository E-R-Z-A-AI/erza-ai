import type { PersonaDeniable, PersonaEnforcement } from '../../../../../contracts/personas.ts';
import type { AgentLoopConfigV2 } from '../../../../../contracts/workflow-agent.ts';
import type { TriggerKind } from '../../../shared/config/workflow-triggers.ts';
import { preset } from '../presets.ts';

export interface Refs {
  profile?: (id: string) => boolean;
  // What stops a model step from calling this profile (no API endpoint and model, a refused key); null when it can.
  model?: (id: string) => { message: string; level: 'error' | 'warning' } | null;
  document?: (id: string) => boolean;
  // Whether a decisions model is ready; a typed-question step warns while it is not.
  decisions?: () => boolean;
  // What stops a service step from running (unknown action, missing or expired connection); null when it is ready.
  service?: (c: { connection: string; service: string; action?: string; trigger?: string }) => string | null;
  // Why a code step's read paths would be refused; projectId null when the project is only known at run time.
  readPaths?: (paths: string[], projectId: string | null) => string | null;
  // Why a trigger of this kind may not start runs in this project (null: the personal space); left out, nothing is refused for it.
  triggers?: (kind: TriggerKind, projectId: string | null) => string | null;
  formMaxFields?: number;
  approvalWaitMaxMs?: number;
  // ACC_WORKFLOW_MAP_ROLLING; left out, a map's refill is warned about as switched off.
  mapRolling?: boolean;
  // The highest loop max in a workflow that holds a persona step; left out, nothing is refused for it.
  roundsMax?: number;
  // Why a persona cannot be asked by another step: unknown, or on a runtime that cannot hold an advisor's refusals.
  advisor?: (personaId: string) => string | null;
  // A persona's name, refusals and how they are kept, and why its agent cannot hold a given set of refusals; for a dispatcher's members.
  persona?: (personaId: string) => { name: string; denies: PersonaDeniable[]; enforcedBy?: PersonaEnforcement | null } | null;
  member?: (personaId: string, denies: PersonaDeniable[]) => string | null;
  // The map step's default and highest concurrency, for the refusal of items that write side by side.
  mapConcurrency?: { default: number; max: number };
}

import { VECTOR_UNAVAILABLE } from '../engine/knowledge-scope.ts';

// What a saved agent config names that can be looked up without a database: its model profiles and its service presets. A connection's tool, a workflow or a kit is looked up when the step starts, where the connection may be offline.
export function agentRefIssues(c: AgentLoopConfigV2, refs: Refs): { message: string; at: string; level?: 'error' | 'warning' }[] {
  const out: { message: string; at: string; level?: 'error' | 'warning' }[] = [];
  if (refs.profile && !refs.profile(c.profileId)) out.push({ message: `There is no model profile "${c.profileId}".`, at: 'profileId' });
  const unusable = refs.profile?.(c.profileId) !== false ? refs.model?.(c.profileId) : null;
  if (unusable) out.push({ ...unusable, at: 'profileId' });
  (c.fallbackProfileIds ?? []).forEach((id, i) => {
    if (refs.profile && !refs.profile(id)) out.push({ message: `There is no model profile "${id}".`, at: `fallbackProfileIds/${i}` });
    else { const why = refs.model?.(id); if (why) out.push({ ...why, at: `fallbackProfileIds/${i}` }); }
  });
  c.tools.forEach((t, i) => {
    if (t.kind !== 'http') return;
    const p = preset(t.presetId);
    if (!p || p.type !== 'http.request') out.push({ message: `There is no HTTP service preset "${t.presetId}".`, at: `tools/${i}/presetId` });
  });
  c.knowledge.forEach((k, i) => {
    if (k.kind === 'vector') out.push({ message: VECTOR_UNAVAILABLE, at: `knowledge/${i}/storeId` });
    else if (k.kind === 'documents' && refs.document) k.ids?.forEach((id, j) => { if (!refs.document!(id)) out.push({ message: `There is no indexed document "${id}".`, at: `knowledge/${i}/ids/${j}` }); });
  });
  c.guards.forEach((g, i) => {
    if (g.model && refs.profile && !refs.profile(g.model.profileId)) out.push({ message: `There is no model profile "${g.model.profileId}" for the guard "${g.id}".`, at: `guards/${i}/model/profileId` });
  });
  return out;
}
