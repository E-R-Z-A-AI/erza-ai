import type { CapabilityRef, SessionSkillSet, SessionStage } from '../../../../contracts/api.ts';
import type { ProviderAdapter, SessionSkill } from './providers/types.ts';

export interface SkillPlan { refs: CapabilityRef[]; restricted: boolean; listed: string | null }

const HANDS_ON: Record<SessionStage, string> = {
  explore: 'say what you found that the next step needs',
  plan: 'state the plan the next step follows',
  build: 'say what changed and where',
  write: 'say where the text is',
  review: 'list what you found, each with where it is',
};

// How the skills chosen for a session reach the runtime: by name where it can be limited to them, otherwise named
// in the request with their file. restricted is claimed only when the runtime itself was limited.
// set: the skills as ordered steps, every step named in the request whatever the runtime, since no runtime orders them.
export function planSkills(adapter: ProviderAdapter, skills: SessionSkill[], root: string, set?: { order: SessionSkillSet; header: string }): SkillPlan {
  const native = new Map(skills.map((s) => [s.id, adapter.nativeSkillName?.(s, root) ?? null]));
  const refs: CapabilityRef[] = skills.map((s) => ({ id: s.id, name: s.name, path: s.path, how: native.get(s.id) ? 'native' : 'listed' }));
  const inSet = new Set(set?.order.steps.map((s) => s.id));
  const steps = (set?.order.steps ?? []).flatMap((step, i) => {
    const s = skills.find((k) => k.id === step.id);
    if (!s) return [];
    const open = native.get(s.id) ? `open the skill "${native.get(s.id)}" with your Skill tool` : `read its instructions file ${s.path}`;
    return [`${i + 1}. ${s.name}${step.stage ? ` (${step.stage})` : ''}: ${s.description || 'no description'}. First ${open}; when done, ${step.stage ? HANDS_ON[step.stage] : 'say what it produced'}.`];
  });
  const listed = skills.filter((s) => !native.get(s.id) && !inSet.has(s.id));
  const blocks = [
    steps.length ? [set!.header, ...steps].join('\n') : '',
    listed.length ? ['Skills chosen for this session. Before using one, read its instructions file; run a script it bundles only when the task needs it:', ...listed.map((s) => `- ${s.name}: ${s.description || 'no description'} (instructions: ${s.path})`)].join('\n') : '',
  ].filter(Boolean);
  return { refs, restricted: adapter.descriptor.capabilities.skillAllowlist === true, listed: blocks.length ? blocks.join('\n\n') : null };
}
