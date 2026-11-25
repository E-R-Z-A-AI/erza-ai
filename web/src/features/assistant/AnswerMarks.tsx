import { useState } from 'react';
import { ANSWER_MARKS, type AnswerMark } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button } from '../../shared/ui.tsx';

const LABEL: Record<AnswerMark, string> = { useful: 'Useful', partly: 'Partly', wasted: 'Wasted' };

export function AnswerMarks({ recordId }: { recordId: string }) {
  const [mark, setMark] = useState<AnswerMark | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choose = (m: AnswerMark) => { setError(null); api(`/api/personal/answers/${recordId}/mark`, { method: 'POST', body: { mark: m } }).then(() => setMark(m), (e: Error) => setError(e.message)); };
  return (
    <div role="group" aria-label="Was this answer useful?" className="flex flex-wrap items-center gap-1.5 text-meta text-faint">
      <span>Was it useful?</span>
      {ANSWER_MARKS.map((m) => <Button key={m} size="md" tone={mark === m ? 'primary' : 'quiet'} aria-pressed={mark === m} onClick={() => choose(m)}>{LABEL[m]}</Button>)}
      {error && <span role="alert" className="text-bad">{error}</span>}
    </div>
  );
}
