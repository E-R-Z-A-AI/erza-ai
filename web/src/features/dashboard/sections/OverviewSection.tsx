import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { APPROVAL_DECIDERS, SESSION_ENDINGS, type DashboardActivity } from '../../../../../contracts/api.ts';
import { compact, money, percent, span, whole } from '../../../shared/charts/format.ts';
import { RANGE_SPAN, sum } from '../model.ts';
import { TAB_LABEL, type DashboardTab } from '../tabs.ts';

// One line per tab: the figure a person looks for first, with the count behind it, and the way into the rest.
export function OverviewSection({ a, onOpen }: { a: DashboardActivity; onOpen: (tab: DashboardTab) => void }) {
  const fresh = sum(a.usage.series.flatMap((s) => [...s.fresh, ...s.output]));
  const cached = sum(a.usage.series.flatMap((s) => s.cached));
  const priced = a.usage.series.filter((s) => s.costReported);
  const ended = sum(SESSION_ENDINGS.flatMap((k) => a.sessions.ended[k]));
  const completed = sum(a.sessions.ended.completed);
  const decided = sum(APPROVAL_DECIDERS.flatMap((k) => a.approvals.decided[k]));
  const asked = sum(a.approvals.decided.person);
  const off = a.schedules.filter((s) => s.off !== null).length;
  const indexed = a.knowledge.filter((k) => k.indexedAt !== null).length;
  const top = a.projects[0];
  const tiles: { tab: DashboardTab; value: ReactNode; note: ReactNode; tone?: 'warn' }[] = [
    { tab: 'cost', value: priced.length ? money(sum(priced.flatMap((s) => s.cost))) : `${compact(fresh)} tokens`,
      note: <>{compact(fresh)} new tokens, {compact(cached)} re-read from cache{a.usage.costMissing.length > 0 && '; some agents report no cost'}</> },
    { tab: 'results', value: ended ? `${percent(completed, ended)} completed` : 'No chat ended', tone: a.sessions.evidence.warned > 0 ? 'warn' : undefined,
      note: <>{whole(completed)} of {whole(ended)} that ended{a.sessions.evidence.warned > 0 && <>; the evidence warned on {whole(a.sessions.evidence.warned)}</>}</> },
    { tab: 'approvals', value: decided ? `${whole(decided)} decided` : a.now.waiting ? `${whole(a.now.waiting)} waiting` : 'Nothing asked', tone: a.now.waiting > 0 ? 'warn' : undefined,
      note: decided ? <>{percent(asked, decided)} asked of you{a.approvals.wait.median !== null && <>, answered in {span(a.approvals.wait.median)} typically</>}{a.now.waiting > 0 && <>; {whole(a.now.waiting)} waiting for you</>}</>
        : a.now.waiting ? 'Waiting for your answer' : 'No agent asked for a decision' },
    { tab: 'schedules', value: a.schedules.length ? `${whole(a.schedules.length - off)} of ${whole(a.schedules.length)} on` : 'No schedule', tone: off > 0 ? 'warn' : undefined,
      note: off > 0 ? `${whole(off)} turned off` : a.schedules.length ? 'All running as planned' : 'Nothing runs on its own yet' },
    { tab: 'work', value: `${whole(a.projects.length)} ${a.projects.length === 1 ? 'project' : 'projects'}`,
      note: top ? <>most chats in <bdi>{top.label}</bdi> ({whole(top.sessions)}); {whole(a.agents.length)} {a.agents.length === 1 ? 'agent' : 'agents'} worked</> : 'No chat in this period' },
    { tab: 'knowledge', value: a.knowledge.length ? `${whole(indexed)} of ${whole(a.knowledge.length)} indexed` : `${whole(a.memory.total)} memories`, tone: a.memory.waiting > 0 ? 'warn' : undefined,
      note: <>{whole(a.memory.total)} memories{a.memory.waiting > 0 && <>, {whole(a.memory.waiting)} proposed and waiting for you</>}; {whole(a.skills.opened.length)} skills opened</> },
  ];
  return (
    <section aria-label={`Overview ${RANGE_SPAN[a.range]}`}>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => (
          <li key={t.tab}>
            <button type="button" onClick={() => onOpen(t.tab)}
              className="group flex h-full w-full min-w-0 flex-col gap-1 surface rounded-panel p-4 text-start shadow-card transition-colors hover:bg-raised">
              <span className="flex items-center justify-between gap-2 text-meta text-muted">{TAB_LABEL[t.tab]}<ArrowRight aria-hidden className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 rtl:rotate-180" /></span>
              <span className="display text-title-lg leading-tight font-normal text-ink tabular-nums">{t.value}</span>
              <span className={`text-meta ${t.tone === 'warn' ? 'text-warn' : 'text-muted'}`}>{t.note}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
