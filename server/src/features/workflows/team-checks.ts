import type { PersonaDeniable } from '../../../../contracts/personas.ts';
import { writesOverlap } from '../board/index.ts';
import type { Refs } from './agent/refs.ts';

export interface DispatchConfig { personaId: string; members: { personaId: string; writes?: string[]; ownLimits?: boolean }[] }
type Issue = { message: string; at: string; level: 'error' | 'warning' };

const WORDS: Record<PersonaDeniable, string> = { write: 'write files', shell: 'run commands', network: 'reach the network', external: 'send data out' };
const say = (tiers: PersonaDeniable[]) => tiers.map((t) => WORDS[t]).join(', ');

// What publish shows about a dispatcher's members, in words: who carries whose refusals, and what an exception lets through.
export function dispatchIssues(c: DispatchConfig, refs: Refs, manual: boolean): Issue[] {
  const out: Issue[] = [];
  if (!manual) out.push({ level: 'warning', at: 'members', message: 'A step that hands work to personas runs only in a run you start by hand; a run from this trigger stops here.' });
  if (!refs.persona) return out;
  const lead = refs.persona(c.personaId);
  c.members.forEach((m, i) => {
    const at = `members/${i}`;
    const member = refs.persona!(m.personaId);
    if (!lead || !member) { out.push({ level: 'error', at, message: `There is no persona "${member ? c.personaId : m.personaId}", so this step cannot start.` }); return; }
    const denies = m.ownLimits ? member.denies : [...new Set([...member.denies, ...lead.denies])];
    const refused = refs.member?.(m.personaId, denies);
    if (refused) out.push({ level: 'error', at, message: `${member.name} cannot work in this team: ${refused}` });
    const more = lead.denies.filter((t) => !member.denies.includes(t));
    if (more.length && m.ownLimits) out.push({ level: 'warning', at: `${at}/ownLimits`, message: `${lead.name} cannot ${say(more)}; ${member.name} can, so ${lead.name} can have that done through ${member.name}. You approve this exception when you publish, and each time ${member.name} does it you are asked.` });
    else if (more.length) out.push({ level: 'warning', at, message: `${member.name} may ${say(more)}, which ${lead.name} may not; in this step it also carries ${lead.name}'s refusals.` });
  });
  for (let i = 0; i < c.members.length; i++) for (let j = i + 1; j < c.members.length; j++) {
    const [a, b] = [c.members[i], c.members[j]];
    if (a.writes?.length && b.writes?.length && writesOverlap(a.writes, b.writes)) out.push({ level: 'warning', at: `members/${j}/writes`, message: `${a.personaId} and ${b.personaId} may write the same files, so their tasks never run at the same time.` });
  }
  return out;
}
