import { Briefcase, Cog, UserRound, type LucideIcon } from 'lucide-react';
import type { WorkflowSummary } from '../../../../contracts/workflows.ts';

export type WorkflowType = 'personal' | 'client' | 'system';

export const TYPES: { value: WorkflowType; label: string; icon: LucideIcon; blurb: string }[] = [
  { value: 'personal', label: 'Personal', icon: UserRound, blurb: 'Your own work.' },
  { value: 'client', label: 'Client', icon: Briefcase, blurb: 'Belongs to a client and can be exported to them.' },
  { value: 'system', label: 'ERZA', icon: Cog, blurb: 'Run by ERZA itself, such as the background summaries.' },
];

export const typeOf = (w: Pick<WorkflowSummary, 'scope'>): WorkflowType => (w.scope.kind === 'client' ? 'client' : w.scope.kind === 'system' ? 'system' : 'personal');
export const isSystem = (w: Pick<WorkflowSummary, 'scope'>) => w.scope.kind === 'system';

export function typeText(w: Pick<WorkflowSummary, 'scope' | 'clientName'>): string {
  if (w.scope.kind === 'client') return w.clientName ? `Client: ${w.clientName}` : 'Client';
  if (w.scope.kind === 'system') return 'ERZA';
  return w.scope.kind === 'organisation' ? 'Organisation' : 'Personal';
}
