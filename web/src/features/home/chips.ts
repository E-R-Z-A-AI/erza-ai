import { Clock, History, Plug, Sparkles } from 'lucide-react';
import type { HomeExtrasResponse, ProjectListItem, SchedulesResponse, SessionSummary } from '../../../../contracts/api.ts';
import type { Chip } from '../assistant/index.ts';
import { plural } from '../../shared/format.ts';

const MAX = 3;

// Real state first (a paused schedule, untested connections, the last session); the rest are requests ERZA answers from what she already reads.
export function buildChips(i: { schedules: SchedulesResponse | null; mcp: HomeExtrasResponse['mcp'] | null; lead: SessionSummary | undefined; project: ProjectListItem | null; open: (s: SessionSummary) => void }): Chip[] {
  const paused = i.schedules?.schedules.find((s) => !s.enabled);
  const chips: Chip[] = [];
  if (paused) chips.push({ label: `Turn ${paused.title} on`, fill: `Turn the ${paused.title} schedule on.`, icon: Clock });
  if (i.mcp && i.mcp.untested > 0) chips.push({ label: `Test ${plural(i.mcp.untested, 'connection')}`, fill: `Test my ${plural(i.mcp.untested, 'connection')}.`, icon: Plug });
  const lead = i.lead;
  if (lead) chips.push({ label: 'Pick up the last chat', fill: `Pick up ${lead.title}.`, icon: History, run: () => i.open(lead) });
  const asks = ['What needs my attention today?', ...(i.project ? [`What changed in ${i.project.name} this week?`] : []), 'What did my agents finish since yesterday?'];
  for (const q of asks) if (chips.length < MAX) chips.push({ label: q, fill: q, icon: Sparkles });
  return chips.slice(0, MAX);
}
