import { ArrowRight, Hand, Inbox, Loader2, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DashboardActivity } from '../../../../../contracts/api.ts';
import { cx, When } from '../../../shared/ui.tsx';
import { useInbox } from '../../inbox/index.ts';
import { whole } from '../../../shared/charts/format.ts';

function Cell({ icon: Icon, count, label, sub, hot, onOpen, open }: { icon: LucideIcon; count: number | null; label: string; sub: ReactNode; hot: boolean; onOpen: () => void; open: string }) {
  return (
    <button type="button" onClick={onOpen} aria-label={`${count ?? ''} ${label}. ${open}`.trim()}
      className="group flex min-w-0 items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-raised">
      <Icon aria-hidden className={cx('size-4 shrink-0', hot ? 'text-live' : 'text-faint', Icon === Loader2 && hot && 'animate-spin')} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cx('display text-title-lg leading-none font-normal tabular-nums', hot ? 'text-ink' : 'text-muted')}>{count === null ? '…' : whole(count)}</span>
          <span className="truncate text-body text-ink">{label}</span>
        </span>
        <span className="mt-0.5 block truncate text-meta text-muted">{sub}</span>
      </span>
      <ArrowRight aria-hidden className="size-4 shrink-0 text-faint transition-colors group-hover:text-ink rtl:-scale-x-100" />
    </button>
  );
}

// What needs the person now and what is running, as three ways into the screens that hold the lists.
export function NowStrip({ now, scoped, projectName, onGo }: { now: DashboardActivity['now']; scoped: boolean; projectName: (id: string) => string; onGo: (view: string, projectId?: string | null) => void }) {
  const { data, waiting } = useInbox();
  const one = now.projects.length === 1 ? now.projects[0] : null;
  return (
    <section aria-label="Now" className="grid grid-cols-1 divide-rule overflow-hidden surface rounded-panel shadow-card max-md:divide-y md:grid-cols-3 md:divide-x rtl:md:divide-x-reverse">
      <Cell icon={Inbox} count={data ? waiting : null} label={waiting === 1 ? 'item in the Inbox' : 'items in the Inbox'} hot={waiting > 0}
        sub={scoped ? 'across all projects' : waiting ? 'approvals, memories, failed runs and more' : 'nothing waits for you'} onOpen={() => onGo('inbox')} open="Open the Inbox" />
      <Cell icon={Hand} count={now.waiting} label={now.waiting === 1 ? 'chat request waits for your answer' : 'chat requests wait for your answer'} hot={now.waiting > 0}
        sub={now.waitingSince ? <>the oldest asked <When at={now.waitingSince} /></> : 'no agent is waiting on you'} onOpen={() => onGo('inbox')} open="Answer in the Inbox" />
      <Cell icon={Loader2} count={now.running} label={now.running === 1 ? 'chat running' : 'chats running'} hot={now.running > 0}
        sub={now.running ? (one ? <>in {projectName(one)}</> : `in ${now.projects.length} projects`) : 'none right now'}
        onOpen={() => (one ? onGo('sessions', one) : onGo('home'))} open={one ? 'Open its chats' : 'Open ERZA'} />
    </section>
  );
}
