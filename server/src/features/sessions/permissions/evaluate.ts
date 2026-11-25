import type { DecidedBy, DecisionRef, RiskTier, TrailStep } from '../../../../../contracts/api.ts';

export const SLOTS = ['floor', 'dataGuard', 'persona', 'teamScope', 'mcp', 'policy'] as const;
export type Slot = (typeof SLOTS)[number];

// layer is absent for an allow that only a session grant explains.
export interface Step { allow: boolean; layer?: DecidedBy; reason: string; fact: string; outcome?: string; scope?: 'session'; ruleId?: string; tier?: RiskTier; passed?: TrailStep[] }
export type Probe = () => Step | null;
export interface Decision { step: Step | null; trail: TrailStep[] }

export const refOf = (s: Step): DecisionRef | null => (s.layer ? { layer: s.layer, ...(s.ruleId ? { ruleId: s.ruleId } : {}), ...(s.tier ? { tier: s.tier } : {}), fact: s.fact } : null);

// Walks the layers in this order and returns the first that decides; a refusal in an earlier layer wins over any later allow.
// A probe left out does not apply on this path; one that throws refuses and is named error.
export function evaluateRequest(probes: Partial<Record<Slot, Probe>>, what: 'call' | 'request'): Decision {
  const trail: TrailStep[] = [];
  for (const slot of SLOTS) {
    const probe = probes[slot];
    if (!probe) { trail.push({ layer: slot, said: 'n/a', fact: '' }); continue; }
    let step: Step | null;
    try { step = probe(); } catch (e) {
      const message = (e as Error).message;
      step = { allow: false, layer: 'error', reason: `ERZA could not check this ${what}, so it was refused: ${message}`, fact: `a check failed: ${message}`, outcome: 'refused: check failed' };
    }
    if (!step) { trail.push({ layer: slot, said: 'pass', fact: '' }); continue; }
    trail.push(...(step.passed ?? []), { layer: step.layer ?? slot, said: step.allow ? 'allow' : 'refuse', fact: step.fact });
    return { step, trail };
  }
  return { step: null, trail };
}
