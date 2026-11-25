import { TONE_TEXT } from '../../../shared/status.ts';
import { Button, Notice, cx } from '../../../shared/ui.tsx';
import { dollars, doneWhenLine, failureShown, runLook, seconds, type NodeRun } from '../runView.ts';

// How one step went in the run on screen: its state, time and cost, why it failed, and the answer it waits for.
export function RunResult({ result, readOnly, onAnswer }: { result: NodeRun; readOnly: boolean; onAnswer: (interruptId: string, decision: 'approve' | 'reject') => void }) {
  const look = runLook(result);
  return (
    <div className="space-y-2">
      <div className={cx('flex flex-wrap items-center gap-2 text-body font-medium', TONE_TEXT[look.tone])}>
        <look.icon aria-hidden className={cx('size-4', look.spin && 'animate-spin')} />{look.label}
        {result.ms !== null && <span className="font-normal text-muted">{seconds(result.ms)}, {dollars(result.costUsd)}</span>}
      </div>
      {result.expects.length > 0 && (
        <ul aria-label="What the step had to produce" className="space-y-0.5">
          {result.expects.map((x) => <li key={x.what} data-expect={x.ok ? 'passed' : 'missing'} className={cx('text-note font-medium', TONE_TEXT[x.ok ? 'ok' : 'bad'])}>{x.what}: {x.ok ? 'passed' : 'missing'}</li>)}
        </ul>
      )}
      {result.doneWhen && <p data-done-when={result.doneWhen.result} className={cx('text-note font-medium', TONE_TEXT[result.doneWhen.result === 'met' ? 'ok' : 'bad'])}>{doneWhenLine(result.doneWhen)}</p>}
      {result.doneWhen?.output && (
        <details data-step-output className="text-note">
          <summary className="cursor-pointer font-medium text-muted">What the step produced</summary>
          <pre className="bidi mt-1 max-h-60 overflow-auto rounded-box bg-sunk p-2 whitespace-pre-wrap break-words text-ink">{result.doneWhen.output}</pre>
        </details>
      )}
      {result.unsure &&<Notice tone="warn" title="Why the agent is not sure">{result.unsure}</Notice>}
      {failureShown(result) && <Notice tone="bad" title="Why it failed">{failureShown(result)}</Notice>}
      {result.state === 'waiting' && result.interruptId && !readOnly && (
        <div className="flex gap-2">
          <Button tone="safe" onClick={() => onAnswer(result.interruptId!, 'approve')}>Approve</Button>
          <Button tone="danger" onClick={() => onAnswer(result.interruptId!, 'reject')}>Reject</Button>
        </div>
      )}
    </div>
  );
}
