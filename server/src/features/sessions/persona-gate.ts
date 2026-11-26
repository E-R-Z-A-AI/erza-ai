import type { PersonaDeniable, PersonaEnforcement, ProviderDescriptor } from '../../../../contracts/api.ts';

const COPYABLE: readonly PersonaDeniable[] = ['write', 'shell'];

// A runtime that never asks ERZA cannot be refused anything, but a read-only run in a throwaway copy of the project cannot change the project.
// The deny must include write (a copy that is thrown away would lose a writer's work) and name nothing a copy cannot contain.
export const copyEnforced = (d: ProviderDescriptor, denies: readonly PersonaDeniable[]): boolean =>
  !d.capabilities.approvals && denies.includes('write') && denies.every((t) => COPYABLE.includes(t));

export function enforcementOf(d: ProviderDescriptor, denies: readonly PersonaDeniable[]): PersonaEnforcement | null {
  if (!denies.length) return null;
  return personaRefusal(d, denies) === null ? 'approvals' : copyEnforced(d, denies) ? 'copy' : null;
}

// A restriction holds only where every call beyond reading comes to ERZA; elsewhere it would be prompt text, so it is refused.
// throwaway: the caller runs the session in a disposable copy, which holds a write restriction where approvals cannot.
export function personaRefusal(d: ProviderDescriptor, denies: readonly PersonaDeniable[], throwaway = false): string | null {
  if (!denies.length) return null;
  if (throwaway && copyEnforced(d, denies)) return null;
  if (!d.capabilities.approvals) return `${d.name} does not send its tool calls to ERZA for approval, so it cannot be kept from ${denies.join(', ')}. Choose a profile on Claude Code or Codex (app-server), or lift the restriction.`;
  if (!d.modes.some((m) => m.asks)) return `${d.name} has no mode that asks before acting, so it cannot be kept from ${denies.join(', ')}.`;
  if (!guarding(d, denies).length) return `${d.name} runs read-only commands itself without asking, so it cannot be kept from the shell. Choose a profile on Claude Code, or lift the shell restriction.`;
  return null;
}

const guarding = (d: ProviderDescriptor, denies: readonly PersonaDeniable[]) => d.modes.filter((m) => m.asks && !(m.ownShell && denies.includes('shell')));

// The mode a restricted persona runs in: the one asked for when it asks before acting, else the runtime's own such mode.
export function personaMode(d: ProviderDescriptor, requested: string | undefined, denies: readonly PersonaDeniable[]): string | undefined {
  if (!denies.length) return requested;
  const asking = guarding(d, denies);
  if (requested !== undefined && !asking.some((m) => m.value === requested)) throw new Error(`This persona may not use ${denies.join(', ')}, and the ${requested} mode lets ${d.name} act without asking. Choose ${asking.map((m) => m.label).join(' or ')}.`);
  return requested ?? (asking.find((m) => m.value === d.defaultMode) ?? asking[0])?.value;
}

// approvalRequired holds only where each such call reaches the person: a runtime ERZA can force to ask, or one that asks in this mode.
// A mode that does not ask runs any command inside its sandbox unasked, and an entry may name any program or word, so no entry is safe there.
export function approvalUnheld(d: ProviderDescriptor, mode: string, required: readonly string[]): string | null {
  if (!required.length || d.capabilities.forcesAsk) return null;
  const current = d.modes.find((m) => m.value === mode);
  if (d.capabilities.approvals && current?.asks) return null;
  const asking = d.capabilities.approvals ? d.modes.filter((m) => m.asks).map((m) => `"${m.label}"`) : [];
  const why = d.capabilities.approvals
    ? `${d.name} in the "${current?.label ?? mode}" mode can act without asking ERZA, so any of these could happen unasked, and which ones it will run cannot be known before the turn`
    : `${d.name} does not send its tool calls to ERZA, so it can act without asking`;
  const instead = [...(asking.length ? [`switch this session to ${asking.join(' or ')}, where ${d.name} asks before anything more`] : []), 'use a profile on Claude Code, which ERZA can make ask'];
  return `The policy for this project asks the person before ${required.join(', ')}, and ${why}. To go on, ${instead.join(', or ')}.`;
}
