import { Cloud, HardDrive, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { AgentProfile } from '../../../../contracts/api.ts';
import { chatWithNext } from '../../shared/draft.ts';

export interface Place { icon: LucideIcon; where: string; trust: string }

// Where an agent's model runs, and whether what it is given leaves this computer, in words, never by colour.
export function placeOf(p: AgentProfile, runtime: string): Place {
  if (p.runtime === 'acp') return { icon: SquareTerminal, where: 'A program on this computer', trust: 'it decides where your work goes' };
  if (p.local) return { icon: HardDrive, where: p.service ?? 'This computer', trust: 'stays on this computer' };
  return { icon: Cloud, where: p.service ?? `${runtime}'s own service`, trust: 'leaves this computer' };
}

// The new chat in the current project opens with this agent picked, in its first mode that bypasses nothing.
export function chatWith(p: AgentProfile, go: (view: string) => void): void {
  const mode = p.modes.find((m) => !m.dangerous) ?? p.modes[0];
  chatWithNext({ provider: p.runtime, mode: mode?.value ?? '', profileId: p.id });
  go('sessions');
}
