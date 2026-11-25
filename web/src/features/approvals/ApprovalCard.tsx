import { ArrowRight, Check, ShieldAlert, X } from 'lucide-react';
import { useId, useState } from 'react';
import type { ApprovalCard as Card } from '../../../../contracts/inbox.ts';
import { Bidi, Button, Notice, TEXTAREA, When, cx } from '../../shared/ui.tsx';
import { stepName } from '../../../../contracts/workflow-step-names.ts';
import { DueCountdown } from './DueCountdown.tsx';
import { answerApproval, outcomeWords, type Decision } from './answer.ts';
import './approval.css';

interface Props { card: Card; onAnswered?: (card: Card, decision: Decision) => void; onOpenRun?: () => void; className?: string }

// One workflow step waiting for a person: what it is, what each answer does, and afterwards what happened.
export function ApprovalCard({ card, onAnswered, onOpenRun, className }: Props) {
  const id = useId();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ decision: Decision; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (decision: Decision, value?: unknown, key: string = decision) => {
    setBusy(key); setError(null);
    try {
      await answerApproval(card, decision, value === undefined && note.trim() ? note.trim() : value);
      setDone({ decision, text: outcomeWords(card, decision) });
      onAnswered?.(card, decision);
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <article aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} className={cx('apv', card.risk && 'risky', className)}>
      <header className="apv-head">
        <span className="apv-where"><Bidi>{card.workflowName}</Bidi>{card.stepType && <><span aria-hidden> · </span>{stepName(card.stepType)}</>}</span>
        {card.risk && <span className="apv-risk"><ShieldAlert aria-hidden className="size-3.5" />Acts outside ERZA</span>}
      </header>
      <h3 id={`${id}-t`} className="apv-q"><Bidi>{card.question}</Bidi></h3>
      <p id={`${id}-d`} className="apv-why">{card.why}{card.dueAt ? <> Answer before <When at={new Date(card.dueAt).toISOString()} />.<DueCountdown dueAt={card.dueAt} /></> : null}</p>
      {card.preview && <Bidi as="p" className="apv-data">{card.preview}</Bidi>}
      <dl className="apv-then">
        <div><dt>If you approve</dt><dd><Bidi>{card.onApprove}</Bidi></dd></div>
        <div><dt>If you reject</dt><dd><Bidi>{card.onReject}</Bidi></dd></div>
      </dl>
      {done ? (
        <p role="status" className={cx('apv-done', done.decision === 'approve' ? 'ok' : 'no')}><Bidi>{done.text}</Bidi></p>
      ) : (
        <>
          {card.canNote && (
            <label className="apv-note" htmlFor={`${id}-n`}>Note (optional)
              <textarea id={`${id}-n`} className={TEXTAREA} rows={2} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy !== null} />
            </label>
          )}
          {error && <Notice tone="bad" title="Not answered">{error}</Notice>}
          <div className="apv-actions">
            <Button tone="safe" size="lg" icon={Check} busy={busy === 'approve'} disabled={busy !== null} onClick={() => void answer('approve')}>Approve</Button>
            <Button tone="danger" size="lg" icon={X} busy={busy === 'reject'} disabled={busy !== null} onClick={() => void answer('reject')}>Reject</Button>
            {onOpenRun && <Button tone="quiet" size="lg" icon={ArrowRight} disabled={busy !== null} onClick={onOpenRun}>Open the run</Button>}
            {card.remember && (
              <Button tone="quiet" size="lg" busy={busy === 'remember'} disabled={busy !== null} onClick={() => void answer('approve', { remember: true }, 'remember')}>
                Approve and remember for {card.remember.hours} hour{card.remember.hours === 1 ? '' : 's'}
              </Button>
            )}
          </div>
        </>
      )}
    </article>
  );
}
