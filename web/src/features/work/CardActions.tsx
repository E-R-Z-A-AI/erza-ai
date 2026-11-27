import { ArrowRight, Check, Forward, Play, RotateCcw } from 'lucide-react';
import { Button } from '../../shared/ui.tsx';
import type { AgentChoice } from './agentChoices.ts';
import { choiceFor } from './agentChoices.ts';
import { WAITING_REASON } from '../../../../contracts/board.ts';
import { isWaiting } from './columns.ts';
import type { ActionCard, CardActions as Actions } from './useCardActions.ts';

// The person's buttons for one card: start it, hand it on, answer its review, or put it back.
export function CardActions({ card, actions, picked, choices, compact }: { card: ActionCard; actions: Actions; picked: AgentChoice | null; choices: AgentChoice[]; compact?: boolean }) {
  const doing = actions.busy === card.id;
  const agent = choiceFor(choices, picked, card.assignee);
  const next = actions.nextOf(card);
  const oldest = actions.queue?.items.find((i) => i.kind === 'in-review')?.cardId;
  return (
    <div className="flex max-w-full shrink-0 flex-wrap gap-1.5">
      {isWaiting(card.status) && card.kind !== 'epic' && <Button busy={doing} disabled={!agent || actions.full} title={actions.full ? 'Review queue full: review something before starting more.' : agent ? `Start with ${agent.label}` : undefined} aria-label={agent && compact ? `Start with ${agent.short}` : undefined} className="max-w-full" onClick={() => void actions.start(card)}>{agent && !compact ? `Start with ${agent.short}` : 'Start'}</Button>}
      {isWaiting(card.status) && card.kind !== 'epic' && actions.full && <Button tone="quiet" onClick={() => actions.askOverride(card)}>Start anyway…</Button>}
      {card.status === 'blocked' && card.kind !== 'epic' && !card.blockedReason?.startsWith(WAITING_REASON) && <Button icon={Play} busy={doing} onClick={() => void actions.start(card)}>Try again</Button>}
      {card.status === 'in_review' && next && <Button icon={Forward} busy={doing} onClick={() => void actions.handOn(card)}>Hand to {next.name}</Button>}
      {card.status === 'in_review' && <Button tone={!oldest || oldest === card.id ? 'primary' : 'default'} icon={Check} busy={doing} onClick={() => void actions.approve(card)}>Approve</Button>}
      {card.sessionIds.length > 0 && <Button tone="quiet" icon={ArrowRight} onClick={() => actions.openSession(card)}>Chat</Button>}
      {(card.status === 'done' || card.status === 'in_review' || card.status === 'blocked') && <Button tone="quiet" icon={RotateCcw} onClick={() => void actions.moveTo(card, 'todo')}>Back to to do</Button>}
    </div>
  );
}
