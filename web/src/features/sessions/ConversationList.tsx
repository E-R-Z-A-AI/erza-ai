import { Pin, PinOff } from 'lucide-react';
import { isActiveSession, type SessionSummary } from '../../../../contracts/api.ts';
import { liveCostMoney } from './liveCost.ts';
import { sessionLook } from '../../shared/status.ts';
import { runtimeWithModel } from './modelLabel.ts';
import { Bidi, StateText, When, cx } from '../../shared/ui.tsx';
import { SampleBadge } from '../sample/index.ts';

export function ConversationList({ groups, current, pinned, nameOf, placeOf, onSelect, onPin }: {
  groups: { title: string; sessions: SessionSummary[] }[]; current: string | null; pinned: ReadonlySet<string>;
  nameOf: (provider: string) => string; placeOf?: (s: SessionSummary) => string; onSelect: (id: string) => void; onPin?: (id: string, on: boolean) => void;
}) {
  const item = (s: SessionSummary) => {
    const isPinned = pinned.has(s.id);
    return (
      <li key={s.id} className="group/conv relative">
        <button type="button" onClick={() => onSelect(s.id)} aria-current={s.id === current ? 'page' : undefined}
          className={cx('relative block w-full rounded-box py-2 ps-3 pe-9 text-start transition-colors', s.id === current ? 'bg-bubble-hi' : 'hover:bg-bubble')}>
          {s.id === current && <span aria-hidden className="absolute inset-y-2 start-0 w-px bg-live" />}
          <span className="sr-only">{nameOf(s.provider)} chat: </span>
          <Bidi className="line-clamp-1 text-body font-medium text-ink">{s.title}</Bidi>
          {s.sample && <span className="mt-0.5 flex items-center gap-1.5 text-meta text-muted"><SampleBadge />Recorded sample: no agent ran</span>}
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-meta text-muted">
            {placeOf && <><Bidi className="truncate">{placeOf(s)}</Bidi><span aria-hidden>·</span></>}
            <StateText look={sessionLook(s.status, s.stop, s.unanswered)} />
            <span aria-hidden>·</span><span className="truncate">{runtimeWithModel(nameOf(s.provider), s)}</span>
            <span aria-hidden>·</span><When at={s.updatedAt} />
            {typeof s.liveCostUsd === 'number' && isActiveSession(s.status) && <><span aria-hidden>·</span><span data-testid="live-cost" className="tabular-nums" title="Estimate of the running turn">{`≈ ${liveCostMoney(s.liveCostUsd)}`}</span></>}
            {s.unattended && <><span aria-hidden>·</span><span>{s.origin === 'workflow' ? 'from a workflow' : 'scheduled'}</span></>}
            {s.withoutIsolation && <><span aria-hidden>·</span><span className="font-medium text-warn">Not sandboxed (your choice)</span></>}
          </span>
          {s.pendingApprovals > 0 && <span className="mt-0.5 block text-meta font-semibold text-warn">{s.pendingApprovals} waiting for you</span>}
          {s.failure && <Bidi className="mt-0.5 line-clamp-1 text-meta text-bad">{s.failure}</Bidi>}
        </button>
        {onPin && <button type="button" onClick={() => onPin(s.id, !isPinned)} aria-pressed={isPinned} aria-label="Pin to the top" title={isPinned ? 'Unpin' : 'Pin to the top'}
          className={cx('absolute end-1.5 top-1.5 inline-flex size-7 items-center justify-center rounded-box text-faint transition-opacity hover:bg-sunk hover:text-ink',
            !isPinned && 'pointer-fine:opacity-0 pointer-fine:group-hover/conv:opacity-100 pointer-fine:focus-visible:opacity-100')}>
          {isPinned ? <PinOff aria-hidden className="size-3.5" /> : <Pin aria-hidden className="size-3.5" />}
        </button>}
      </li>
    );
  };
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.title} className="space-y-1">
          <h2 className="px-3 text-caption font-semibold text-muted">{g.title} <span className="font-normal text-faint">{g.sessions.length}</span></h2>
          <ul className="space-y-0.5">{g.sessions.map(item)}</ul>
        </div>
      ))}
    </div>
  );
}
