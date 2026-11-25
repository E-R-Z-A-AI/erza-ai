import { Trash2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { WAITING_REASON, type BoardCardDetail, type BoardCardRow } from '../../../../contracts/board.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Bidi, Button, Notice, Skeleton } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ActivityLog } from './ActivityLog.tsx';
import { cardPath } from './boardApi.ts';
import { CardActions } from './CardActions.tsx';
import { CardFields } from './CardFields.tsx';
import type { TileContext } from './CardTile.tsx';
import { CriteriaList } from './CriteriaList.tsx';
import { DependencyPicker } from './DependencyPicker.tsx';
import { DonePanel } from './DonePanel.tsx';
import { EpicSection } from './EpicSection.tsx';
import { EstimateSection } from './EstimateSection.tsx';
import { BranchSection } from '../changes/index.ts';
import { CardWorkflowStart } from '../workflows/project-run/index.ts';
import { KitTask } from './KitTask.tsx';
import { NeedsFirst } from './NeedsFirst.tsx';
import { ProposalList } from './ProposalList.tsx';
import { SubtaskList } from './SubtaskList.tsx';
import { useCardEdit } from './useCardEdit.ts';

const LIVE = ['board-changed'] as const;

// The open card beside the board. Escape closes it and puts focus back on the card it came from.
export function CardPanel({ projectId, cardId, rows, ctx, assignees, onClose, onOpen, changed }: {
  projectId: string; cardId: string; rows: BoardCardRow[]; ctx: TileContext; assignees: { value: string; label: string }[];
  onClose: () => void; onOpen: (id: string) => void; changed: () => Promise<unknown>;
}) {
  const detail = useResource<BoardCardDetail>(cardPath(projectId, cardId));
  const ref = useRef<HTMLElement>(null);
  useLiveRefresh(LIVE, () => { void detail.reload(); });
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, [cardId]);
  const close = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    onClose();
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card-open="${CSS.escape(cardId)}"]`)?.focus());
  };
  const d = detail.data?.card.id === cardId ? detail.data : null;
  const refresh = () => Promise.all([detail.reload(), changed()]);
  return (
    <aside ref={ref} tabIndex={-1} aria-label="Card detail" data-allow-overlay onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
      className="relative h-fit max-h-[calc(100dvh-3rem)] min-w-0 space-y-5 overflow-auto surface rounded-[18px] p-5 shadow-pop focus:outline-none xl:sticky xl:top-6 max-sm:fixed max-sm:inset-x-0 max-sm:top-(--topbar-h) max-sm:bottom-(--dock-b) max-sm:z-10 max-sm:h-auto max-sm:max-h-none max-sm:overscroll-contain max-sm:rounded-none max-sm:border-x-0 max-sm:p-4">
      <Button tone="quiet" icon={X} onClick={close} aria-label="Close card" className="absolute end-3 top-3" />
      {detail.error && !d && <Notice tone="bad" title="That card could not be opened" onRetry={() => void detail.reload()}>{detail.error}</Notice>}
      {!d && !detail.error && <Skeleton rows={4} />}
      {d && <Open key={d.card.id} d={d} projectId={projectId} rows={rows} ctx={ctx} assignees={assignees} onOpen={onOpen} refresh={refresh} detailReload={detail.reload} changed={changed} />}
    </aside>
  );
}

function Open({ d, projectId, rows, ctx, assignees, onOpen, refresh, detailReload, changed }: {
  d: BoardCardDetail; projectId: string; rows: BoardCardRow[]; ctx: TileContext; assignees: { value: string; label: string }[];
  onOpen: (id: string) => void; refresh: () => Promise<unknown>; detailReload: () => Promise<unknown>; changed: () => Promise<unknown>;
}) {
  const { card } = d;
  const edit = useCardEdit(projectId, card, detailReload, changed);
  const parent = rows.find((r) => r.id === card.parentId) ?? null;
  return (
    <>
      <div className="space-y-1 pe-8">
        <p className="font-mono text-meta text-faint">{ctx.prefix}-{card.number}</p>
        <Bidi as="p" className="text-heading font-semibold break-words">{card.title}</Bidi>
      </div>
      {edit.error && <Notice tone="bad" title="That change was not saved">{edit.error}</Notice>}
      {card.status === 'blocked' && card.blockedReason && (card.blockedReason.startsWith(WAITING_REASON) ? <Notice tone="neutral" title="Waiting"><Bidi>{card.blockedReason}</Bidi></Notice> : <Notice tone="bad" title="Why it stopped"><Bidi>{card.blockedReason}</Bidi></Notice>)}
      <CardActions card={card} actions={ctx.actions} picked={ctx.picked} choices={ctx.choices} />
      {card.kind !== 'epic' && ['backlog', 'todo', 'blocked'].includes(card.status) && <CardWorkflowStart projectId={projectId} cardId={card.id} onStarted={() => void refresh()} />}
      {card.kind === 'epic' && <EpicSection projectId={projectId} card={card} actions={ctx.actions} />}
      {d.kit && <KitTask projectId={projectId} card={card} kit={d.kit} actions={ctx.actions} edit={edit} reload={detailReload} />}
      {card.links.branch && d.prBase && <p className="text-note text-muted">Goes into <code className="break-all">{d.prBase}</code></p>}
      {card.links.branch && <BranchSection key={card.links.branch} projectId={projectId} branch={card.links.branch} />}
      <CardFields key={card.version} card={card} edit={edit} assignees={assignees} links={ctx.links} jobs={rows.filter((r) => r.kind === 'epic').map((r) => ({ value: r.id, label: r.title }))} />
      <CriteriaList key={`c${card.version}`} card={card} edit={edit} projectId={projectId} changed={refresh} />
      {card.kind !== 'epic' && <DonePanel key={`d${card.version}`} projectId={projectId} card={card} edit={edit} actions={ctx.actions} />}
      {card.kind !== 'epic' && <EstimateSection key={`e${card.version}`} projectId={projectId} card={card} />}
      <DependencyPicker card={card} blockers={d.blockers} others={rows} prefix={ctx.prefix} edit={edit} />
      <NeedsFirst projectId={projectId} card={card} rows={rows} prefix={ctx.prefix} changed={refresh} />
      <ProposalList projectId={projectId} card={card} rows={rows} prefix={ctx.prefix} changed={refresh} />
      <SubtaskList projectId={projectId} card={card} subtasks={d.subtasks} parent={parent} prefix={ctx.prefix} open={onOpen} changed={refresh} />
      <ActivityLog projectId={projectId} cardId={card.id} activity={d.activity} more={d.activityNext !== null} changed={refresh} />
      <Button tone="quiet" icon={Trash2} onClick={() => void ctx.actions.remove(card)}>Remove card</Button>
    </>
  );
}
