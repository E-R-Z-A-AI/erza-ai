import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

type Config = { personaId: string; asks?: string[]; members: { personaId: string; writes?: string[]; ownLimits?: boolean }[] };

// An exception to the lead's limits is its own manifest entry, so marking one is a widening the person approves.
const reach = (c: unknown) => {
  const d = c as Config;
  return {
    profiles: [d.personaId, ...d.members.map((m) => m.personaId), ...(d.asks ?? [])].map((id) => `persona:${id}`).concat(d.members.filter((m) => m.ownLimits).map((m) => `persona-own-limits:${m.personaId}`)),
    paths: [...new Set(d.members.flatMap((m) => m.writes ?? []))],
  };
};

export const node: NodeModule = { spec, step, sample, traits: { needs: ['model', 'network', 'files', 'person'], reach, exportable: false, reason: 'it needs agent sessions and the team engine, which the exported copy does not run' } };
