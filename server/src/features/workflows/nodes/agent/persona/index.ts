import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['model', 'network', 'files'], reach: (c) => { const p = c as { personaId: string; asks?: string[] }; return { profiles: [p.personaId, ...(p.asks ?? [])].map((id) => `persona:${id}`) }; }, exportable: false, reason: 'it needs an agent session, which the exported copy does not run' } };
