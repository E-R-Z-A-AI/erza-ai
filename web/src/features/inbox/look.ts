import { ArrowUpCircle, Brain, CalendarClock, FilePen, GitBranch, Hand, KanbanSquare, MessageSquare, ShieldAlert, Sparkles, Wrench, XCircle, type LucideIcon } from 'lucide-react';
import { INBOX_KIND_WORDS, type InboxCall, type InboxItem, type InboxKind } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';

// An answer that lets something proceed is shown in the safe colour wherever it appears.
const GRANTS = ['allow', 'allow-session', 'approve'];
export const grants = (c: InboxCall): boolean => GRANTS.includes(String(c.body?.decision));

// label: the stamp; chip: the filter.
const KIND: Record<InboxKind, { label: string; chip: string; icon: LucideIcon }> = {
  approval: { label: 'Your decision', chip: 'Decisions', icon: Hand },
  session: { label: 'Stopped', chip: 'Stopped', icon: XCircle },
  memory: { label: 'To remember', chip: 'To remember', icon: Brain },
  proposal: { label: 'Kit proposal', chip: 'Proposals', icon: FilePen },
  background: { label: 'Background work', chip: 'Background work', icon: Hand },
  skill: { label: 'Skill draft', chip: 'Skills', icon: Sparkles },
  schedule: { label: 'Schedule', chip: 'Schedules', icon: CalendarClock },
  health: { label: 'Problem', chip: 'Setup', icon: ShieldAlert },
  copy: { label: 'Changes', chip: 'Changes', icon: GitBranch },
  card: { label: 'Card to review', chip: 'Cards to review', icon: KanbanSquare },
  note: { label: 'Note', chip: 'Notes', icon: MessageSquare },
};

// A setup line that is not a problem is news, and says so in its word, not only in its tone.
const UPDATE = { label: 'Update', icon: ArrowUpCircle };
// A skill line that warns is not a draft yet: its sessions keep going wrong.
const TROUBLE = { label: 'Going wrong', icon: Wrench };
const BEHAVIOUR = { label: 'Behaviour change', icon: Sparkles };

export const lookOfItem = (item: InboxItem): StateLook => {
  const k = item.id.startsWith('improvement:') ? BEHAVIOUR : item.kind === 'health' && item.tone === 'neutral' ? UPDATE : item.kind === 'skill' && item.tone === 'warn' ? TROUBLE : KIND[item.kind] ?? { label: item.kind, icon: ShieldAlert };
  return { label: k.label, icon: k.icon, tone: item.tone };
};

export const kindName = (kind: InboxKind): string => { const w = INBOX_KIND_WORDS[kind]?.[1] ?? kind; return w.charAt(0).toUpperCase() + w.slice(1); };

export const kindChip = (kind: InboxKind): { label: string; icon: LucideIcon } => ({ label: KIND[kind]?.chip ?? kind, icon: KIND[kind]?.icon ?? ShieldAlert });
