import type { DashboardCarrier } from '../../../../../contracts/api.ts';
import { Bidi, ProjectMark } from '../../../shared/ui.tsx';
import { ChartFrame } from '../../../shared/charts/ChartFrame.tsx';
import { compact, money, span, whole } from '../../../shared/charts/format.ts';
import { RankedBars, type RankedRow } from '../../../shared/charts/RankedBars.tsx';
import { agentLabel, RANGE_SPAN } from '../model.ts';
import { Section, Sheet } from '../Section.tsx';
import type { SectionProps } from './props.ts';

const detail = (c: DashboardCarrier) => [span(c.workMs), c.tokens !== null ? `${compact(c.tokens)} tokens${c.cached ? `, ${compact(c.cached)} re-read from cache` : ''}` : 'no tokens reported', c.costUsd !== null ? money(c.costUsd) : 'no cost reported'].join(' · ');
const sessions = (n: number) => `${whole(n)} chat${n === 1 ? '' : 's'}`;

export function CarriersSection({ a, names, onOpenProject }: SectionProps & { onOpenProject: (id: string) => void }) {
  const empty = { kind: 'empty' as const, text: `No chat ran ${RANGE_SPAN[a.range]}.` };
  const projects: RankedRow[] = a.projects.map((c) => ({ id: c.id, value: c.sessions, shown: sessions(c.sessions), detail: detail(c), label: <ProjectMark id={c.id} name={<Bidi>{c.label}</Bidi>} />, onOpen: () => onOpenProject(c.id), openLabel: `Show the dashboard for ${c.label}` }));
  const agents: RankedRow[] = a.agents.map((c) => ({ id: c.id, value: c.sessions, shown: sessions(c.sessions), detail: detail(c), label: agentLabel(c.provider ?? '', c.model, names) }));
  return (
    <Section id="dash-carriers" title="Where the work goes" lead={`Chats with a turn ${RANGE_SPAN[a.range]}, with the time their turns ran, their tokens and their cost.`}>
      <Sheet>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-2">
          {!a.projectId && (
            <ChartFrame title="Projects" figure="Open one to see the dashboard for that project alone." state={projects.length ? { kind: 'ok' } : empty}>
              <RankedBars label="Projects by chats" rows={projects} />
            </ChartFrame>
          )}
          <ChartFrame title="Agents" figure="An agent and the model it ran." state={agents.length ? { kind: 'ok' } : empty} className={a.projectId ? 'lg:col-span-2 lg:max-w-3xl' : undefined}>
            <RankedBars label="Agents by chats" rows={agents} />
          </ChartFrame>
        </div>
      </Sheet>
    </Section>
  );
}
