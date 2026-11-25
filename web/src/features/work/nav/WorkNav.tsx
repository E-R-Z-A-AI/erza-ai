import type { ReviewQueue } from '../../../../../contracts/agile.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { queuePath } from '../agileApi.ts';
import { workHref, type WorkRoute } from './routes.ts';

const PAGES = [
  { page: 'board', label: 'Board', parts: [] },
  { page: 'today', label: 'Today', parts: ['today'] },
  { page: 'plan', label: 'Plan', parts: ['plan'] },
  { page: 'rounds', label: 'Rounds', parts: ['rounds'] },
  { page: 'jobs', label: 'Big jobs', parts: ['jobs'] },
  { page: 'reports', label: 'Reports', parts: ['reports'] },
] as const;

export function WorkNav({ projectId, current }: { projectId: string; current: WorkRoute['page'] }) {
  const queue = useResource<ReviewQueue>(queuePath(projectId));
  useLiveRefresh(['board-changed'], () => { void queue.reload(); });
  const waiting = queue.data?.count ?? 0;
  return (
    <nav aria-label="Work pages" className="flex flex-wrap gap-1.5">
      {PAGES.map((p) => {
        const here = p.page === current;
        const count = p.page === 'today' && waiting > 0 ? waiting : 0;
        return (
          <a key={p.page} href={workHref(projectId, ...p.parts)} aria-current={here ? 'page' : undefined}
            aria-label={count ? `${p.label}, ${count} waiting for you` : undefined}
            className={cx('inline-flex h-9 items-center rounded-full px-3.5 text-item font-medium whitespace-nowrap transition-colors', here ? 'bg-bubble-hi text-ink' : 'text-muted hover:bg-bubble hover:text-ink')}>
            {p.label}{count > 0 && <span aria-hidden className="ms-1.5 rounded-full bg-warn-soft px-1.5 text-caption font-semibold text-warn">{count}</span>}
          </a>
        );
      })}
    </nav>
  );
}
