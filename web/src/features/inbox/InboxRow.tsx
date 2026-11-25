import { ArrowRight, Check, ChevronDown, X } from 'lucide-react';
import { useId, type KeyboardEvent } from 'react';
import type { InboxLine } from './fold.ts';
import { Bidi, Button, ProjectMark, StateCell, When, cx } from '../../shared/ui.tsx';
import { grants, lookOfItem } from './look.ts';
import { isArmed, openItem, settle, settleAll } from './store.ts';
import { SampleBadge } from '../sample/index.ts';

export const PRIMARY_KEY = 'a';

type Go = (view: string, projectId?: string | null) => void;

// One line: what, where, since when, and the one thing that settles it. Enter opens where it lives; A does the main action.
// Laid out by the width of its list (@container), so it reads the same in a narrow column as on a phone.
export function InboxRow({ item, onGo, compact = false, expanded = false, onExpand }: { item: InboxLine; onGo: Go; compact?: boolean; expanded?: boolean; onExpand?: () => void }) {
  const id = useId();
  // Whatever can be settled in place shows what it settles and both answers, even on the short list.
  const full = !compact || item.action !== null;
  const reviewHere = item.open.view === 'inbox' && onExpand;
  const open = () => (reviewHere ? onExpand() : openItem(item, onGo));
  const group = item.repeats ?? [item];
  const many = group.length > 1;
  const primary = () => (item.action ? (many ? settleAll(group, item.action.label) : settle(item, item.action)) : open());
  const dismiss = () => (many ? settleAll(group.map((g) => ({ ...g, action: g.dismiss ?? null })), item.dismiss!.label) : settle(item, item.dismiss!));
  const onKey = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') { e.preventDefault(); open(); }
    else if (e.key.toLowerCase() === PRIMARY_KEY) { e.preventDefault(); primary(); }
  };
  const sure = Boolean(item.action?.confirm && isArmed(group[0].id));
  const label = sure ? `Confirm: ${item.action!.label}` : item.action?.label ?? item.open.label;
  const Icon = item.action ? Check : reviewHere ? ChevronDown : ArrowRight;

  return (
    <li tabIndex={0} onKeyDown={onKey} aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} aria-keyshortcuts={`Enter ${PRIMARY_KEY.toUpperCase()}`}
      className={cx('group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2.5 transition-colors focus-visible:bg-bubble focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live @xl:grid-cols-[var(--state-col)_minmax(0,1fr)_auto] @xl:py-2', expanded && 'bg-bubble')}>
      <div className="flex min-w-0 items-center gap-2 @xl:col-start-1">
        <StateCell look={lookOfItem(item)} size="sm" />
        <When at={item.since} className={cx('text-meta whitespace-nowrap text-faint @xl:hidden', compact && 'hidden')} />
      </div>
      <div className="col-span-2 row-start-2 min-w-0 @xl:col-span-1 @xl:col-start-2 @xl:row-start-1">
        <div id={`${id}-t`} className={cx('text-body font-medium text-ink', compact ? 'line-clamp-1' : 'line-clamp-2 break-words')}><Bidi line>{item.title}</Bidi>{item.sample && <SampleBadge className="ms-2" />}{many && <span className="ms-2 font-normal text-faint">×{group.length}</span>}</div>
        <div id={`${id}-d`} className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta text-muted">
          {item.projectId && item.projectName && <ProjectMark id={item.projectId} name={<Bidi>{item.projectName}</Bidi>} className="max-w-full" />}
          {item.projectId && item.projectName && <span aria-hidden className="hidden @xl:inline">·</span>}
          {full && item.detail && <><Bidi line className="line-clamp-2 min-w-0 basis-full @xl:line-clamp-1 @xl:max-w-[80ch] @xl:basis-auto">{item.detail}</Bidi><span aria-hidden className="hidden @xl:inline">·</span></>}
          <When at={item.since} className={cx('shrink-0 text-faint', compact ? 'inline' : 'hidden @xl:inline')} />
        </div>
        {full && item.members && (
          <ul aria-label="Projects this covers" className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {item.members.map((m) => (
              <li key={m.projectId}><button type="button" onClick={() => onGo('kit', m.projectId)} title={m.detail} className="text-meta text-live hover:underline"><Bidi>{m.projectName}</Bidi></button></li>
            ))}
          </ul>
        )}
      </div>
      <div className={cx('flex shrink-0 items-center gap-1.5 @xl:col-start-3 @xl:row-start-1', compact ? 'col-start-2 row-start-1' : 'col-span-2 row-start-3 @xl:col-span-1')}>
        <Button tone={item.action && grants(item.action) ? 'safe' : 'default'} icon={Icon} onClick={primary} aria-expanded={reviewHere ? expanded : undefined} aria-keyshortcuts={PRIMARY_KEY.toUpperCase()}>
          {label}
          <kbd aria-hidden className="ms-0.5 hidden rounded-cell bg-bubble-press px-1 text-label text-faint group-focus-visible:inline">{PRIMARY_KEY.toUpperCase()}</kbd>
        </Button>
        {full && (reviewHere || item.open.workflowId) && item.action && <Button tone="quiet" icon={reviewHere ? ChevronDown : ArrowRight} onClick={open} aria-expanded={reviewHere ? expanded : undefined}>{item.open.label}</Button>}
        {full && item.dismiss && <Button tone="quiet" icon={X} onClick={dismiss}>{item.dismiss.label}</Button>}
        {full && !many && item.also?.map((call) => <Button key={call.label} tone="quiet" onClick={() => settle(item, call)}>{call.label}</Button>)}
      </div>
    </li>
  );
}
