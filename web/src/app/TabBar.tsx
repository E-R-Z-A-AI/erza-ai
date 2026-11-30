import { FolderGit2, Inbox, MessageSquare, MoreHorizontal, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { RefObject } from 'react';
import { useInbox } from '../features/inbox/index.ts';
import { cx } from '../shared/ui.tsx';

interface Props { view: string; running: number; onGo: (view: string) => void; onMenu: () => void; menuOpen: boolean; menuRef: RefObject<HTMLButtonElement | null> }

// The phone's own navigation: the places used most, one thumb away, and the full list (Settings included) behind More.
export function TabBar({ view, running, onGo, onMenu, menuOpen, menuRef }: Props) {
  const { waiting } = useInbox();
  const tab = (id: string, label: string, Icon: LucideIcon, here: boolean, run: () => void, extra?: { ref?: RefObject<HTMLButtonElement | null>; aria?: string; expanded?: boolean; badge?: { n: number; what: string } }) => (
    <li key={id} className="flex-1">
      <button ref={extra?.ref} type="button" onClick={run} aria-current={here ? 'page' : undefined} aria-label={extra?.aria} aria-expanded={extra?.expanded}
        className={cx('flex h-full w-full flex-col items-center justify-center gap-0.5 text-label font-medium transition-colors duration-(--dur-hover)', here ? 'text-rail-ink' : 'text-rail-muted')}>
        <span className={cx('relative grid h-7 w-12 place-items-center rounded-box transition-colors duration-(--dur-hover)', here && 'bg-rail-active')}>
          <Icon aria-hidden strokeWidth={1.6} className="size-5" />
          {extra?.badge?.n ? <span data-count={extra.badge.what} className="absolute end-1 top-0 rounded-full bg-live-fill px-1.5 text-label leading-4 font-semibold text-on-live">{extra.badge.n}<span className="sr-only"> {extra.badge.what}</span></span> : null}
        </span>
        {label}
      </button>
    </li>
  );
  return (
    <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-20 bg-rail pb-[env(safe-area-inset-bottom,0px)] lg:hidden">
      <ul className="flex h-(--tabbar-h)">
        {tab('home', 'ERZA', MessageSquare, view === 'home', () => onGo('home'))}
        {tab('inbox', 'Inbox', Inbox, view === 'inbox', () => onGo('inbox'), { badge: { n: waiting, what: 'waiting for you' } })}
        {tab('chats', 'Chats', SquareTerminal, view === 'chats' || view === 'sessions', () => onGo('chats'), { badge: { n: running, what: 'running' } })}
        {tab('projects', 'Projects', FolderGit2, view === 'projects', () => onGo('projects'))}
        {tab('more', 'More', MoreHorizontal, false, onMenu, { ref: menuRef, aria: 'More, open menu', expanded: menuOpen })}
      </ul>
    </nav>
  );
}
