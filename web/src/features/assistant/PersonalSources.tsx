import type { PersonalAnswer, PersonalAnswerSource } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { Bidi, Notice } from '../../shared/ui.tsx';
import { AnswerMarks } from './AnswerMarks.tsx';

const KIND: Record<PersonalAnswerSource['kind'], string> = { store: 'Inbox', graph: 'Project', knowledge: 'File', session: 'Conversation' };

// An answer from ERZA's own records: each source opens where it lives, and a missing model is said, never hidden.
export function PersonalSources({ answer, onGo }: { answer: PersonalAnswer; onGo: (view: string, projectId?: string | null) => void }) {
  const open = (s: PersonalAnswerSource) => {
    if (s.kind === 'store') onGo('inbox');
    else if (s.kind === 'session' && s.projectId) { openSessionNext(s.projectId, s.ref); onGo('sessions', s.projectId); }
    else if (s.projectId) onGo('overview', s.projectId);
  };
  return (
    <div className="space-y-2">
      {answer.sources.length > 0 && (
        <ul aria-label="Where this answer came from" className="flex flex-wrap items-center gap-1.5 text-meta">
          <li className="text-faint">From</li>
          {answer.sources.map((s) => (
            <li key={`${s.kind}:${s.ref}`}>
              <button type="button" onClick={() => open(s)} disabled={s.kind !== 'store' && !s.projectId} title={KIND[s.kind]}
                className="inline-flex max-w-72 items-center gap-1 rounded-box border border-rule-strong px-2 py-0.5 text-muted transition-colors hover:border-live hover:text-ink disabled:opacity-50">
                {KIND[s.kind] !== s.label && <span className="text-faint">{KIND[s.kind]}</span>}<Bidi className="truncate">{s.label}</Bidi>
              </button>
            </li>
          ))}
        </ul>
      )}
      {answer.recordId && <AnswerMarks key={answer.recordId} recordId={answer.recordId} />}
      {answer.warning && <Notice tone="warn" title="No model answered">{answer.warning}</Notice>}
    </div>
  );
}
