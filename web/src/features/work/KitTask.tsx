import { Bot, Link2Off } from 'lucide-react';
import type { BoardCard, KitLink, KitProposalKind } from '../../../../contracts/board.ts';
import { Markdown } from '../../shared/Markdown.tsx';
import { Bidi, Button, Notice, StateCell } from '../../shared/ui.tsx';
import { flowLines } from '../../shared/words.ts';
import { ApproveButton, fromKit, NO_REASON, TaskEditor, TaskInstructions, taskLook } from '../tasks/index.ts';
import { ScopeRequestPanel } from '../scope-approval/index.ts';
import { KitFile } from './KitFile.tsx';
import type { CardActions } from './useCardActions.ts';
import type { CardEdit } from './useCardEdit.ts';

const PROPOSAL: Record<KitProposalKind, { title: string; button: string }> = {
  done: { title: 'The kit task is done. Move to Done?', button: 'Mark done' },
  review: { title: 'The kit task is in review. Move to In review?', button: 'Move to In review' },
  blocked: { title: 'The kit task is blocked. Move to Blocked?', button: 'Move to Blocked' },
};

// The kit's files stay the source of truth; the card only offers what follows from them, and the person decides.
export function KitTask({ projectId, card, kit, actions, edit, reload }: { projectId: string; card: BoardCard; kit: KitLink; actions: CardActions; edit: CardEdit; reload: () => Promise<unknown> }) {
  const { task, proposal } = kit;
  const plain = task ? fromKit(task) : null;
  const accept = () => void (proposal === 'done' ? actions.done(card) : actions.moveTo(card, proposal === 'review' ? 'in_review' : 'blocked'));
  return (
    <section aria-label="Kit task" className="space-y-3 rounded-box border border-rule p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-meta font-semibold text-muted">Kit task <span className="font-mono text-faint">{kit.ref}</span></h3>
        <Button tone="quiet" icon={Link2Off} onClick={() => void edit.save({ links: { ...card.links, task: null } })}>Unlink</Button>
      </div>
      {!task && <Notice tone="warn" title="This kit task is not in the project any more">It was moved or deleted. The card is unchanged; unlink it or keep it as it is.</Notice>}
      {task && (
        <>
          <div className="flex flex-wrap items-center gap-2"><StateCell look={taskLook(task.state)} size="sm" /><Bidi className="text-body font-medium [overflow-wrap:anywhere]">{task.title}</Bidi></div>
          <p className="text-note text-muted">Responsible: <Bidi>{!task.owner || task.owner === 'owner' ? 'the project owner' : task.owner}</Bidi></p>
          {proposal && (
            <Notice tone={proposal === 'blocked' ? 'warn' : 'neutral'} title={PROPOSAL[proposal].title} action={<Button tone={proposal === 'done' ? 'primary' : 'default'} busy={actions.busy === card.id} onClick={accept}>{PROPOSAL[proposal].button}</Button>}>
              {proposal === 'blocked' && <Markdown text={task.reason ?? NO_REASON} />}
            </Notice>
          )}
          {card.status === 'blocked' && <ScopeRequestPanel projectId={projectId} cardId={card.id} onDone={() => void reload()} />}
          {!proposal && task.state === 'blocked' && <Markdown text={task.reason ?? NO_REASON} className="text-note text-muted [overflow-wrap:anywhere]" />}
          {task.goal && <Bidi as="p" className="whitespace-pre-line text-note text-muted [overflow-wrap:anywhere]">{flowLines(task.goal)}</Bidi>}
          {task.state !== 'done' && (
            <div className="flex flex-wrap gap-2">
              <Button icon={Bot} busy={actions.busy === card.id} onClick={() => void actions.start(card)} title="Starts a chat that carries the task and its instructions">Continue in a chat</Button>
              {task.state === 'blocked' && plain && <ApproveButton projectId={projectId} task={plain} onSaved={() => void reload()} />}
            </div>
          )}
          {plain && <TaskEditor key={`e-${kit.ref}`} projectId={projectId} task={plain} onSaved={() => void reload()} />}
          {plain && <TaskInstructions key={`i-${kit.ref}`} projectId={projectId} task={plain} onSaved={() => void reload()} />}
          <div className="flex flex-wrap gap-1">
            <KitFile projectId={projectId} path={task.contract} label="CONTRACT.md" />
            {task.report && <KitFile projectId={projectId} path={task.report} label="REPORT.md" />}
          </div>
        </>
      )}
    </section>
  );
}
