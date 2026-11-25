import { Check, X } from 'lucide-react';
import { useState } from 'react';
import type { BoardCardRow } from '../../../../contracts/board.ts';
import type { BoardProposal, ProposalPayloads } from '../../../../contracts/board-proposals.ts';
import { Bidi, Button, INPUT, TEXTAREA } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';

const TITLE: Record<BoardProposal['kind'], string> = {
  'write-card': 'A fuller write-up', breakdown: 'Cards for a goal', block: 'Looks stuck', 'suggest-next': 'Next card', 'suggest-agent': 'Who should take it',
};
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

// One proposal with everything it would change. Apply sends the person's edit, if any; nothing changes before that.
export function ProposalReview({ projectId, p, rows, prefix, open, changed }: {
  projectId: string; p: BoardProposal; rows: BoardCardRow[]; prefix: string; open?: (id: string) => void; changed: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const write = p.kind === 'write-card' ? (p.payload as ProposalPayloads['write-card']) : null;
  const [description, setDescription] = useState(write?.stage === 'draft' ? write.description : '');
  const [criteria, setCriteria] = useState(write?.stage === 'draft' ? write.criteria.join('\n') : '');
  const [answers, setAnswers] = useState<string[]>(write?.stage === 'questions' ? write.questions.map(() => '') : []);
  const card = p.cardId ? rows.find((r) => r.id === p.cardId) : null;
  const run = async (what: string, call: () => Promise<unknown>) => {
    setBusy(what); setError(null);
    try { await call(); await changed(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const edited = write?.stage === 'draft' ? { stage: 'draft' as const, description, criteria: lines(criteria) } : undefined;

  return (
    <li className="min-w-0 space-y-2 rounded-[14px] border border-rule p-3" id={`proposal-${p.id}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p className="text-item font-medium">{TITLE[p.kind]}</p>
        {card && (open ? <button type="button" className="min-h-[44px] text-note text-muted underline" onClick={() => open(card.id)}>{prefix}-{card.number}</button> : <span className="text-note text-muted">{prefix}-{card.number}</span>)}
      </div>
      <Bidi as="p" className="text-note text-muted break-words">{p.reason}</Bidi>
      {write?.stage === 'questions' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void run('answer', () => boardApi.answer(projectId, p.id, answers)); }}>
          {write.questions.map((q, i) => (
            <label key={i} className="block text-note"><Bidi>{q}</Bidi>
              <input value={answers[i]} dir="auto" onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} className={INPUT} />
            </label>
          ))}
          <Button type="submit" tone="primary" busy={busy === 'answer'}>Send answers</Button>
        </form>
      )}
      {write?.stage === 'draft' && (
        <div className="space-y-2">
          <label className="block text-label font-medium text-faint">Description
            <textarea value={description} dir="auto" rows={4} onChange={(e) => setDescription(e.target.value)} className={TEXTAREA} />
          </label>
          <label className="block text-label font-medium text-faint">Criteria, one per line
            <textarea value={criteria} dir="auto" rows={3} onChange={(e) => setCriteria(e.target.value)} className={TEXTAREA} />
          </label>
        </div>
      )}
      {p.kind === 'breakdown' && <Breakdown b={p.payload as ProposalPayloads['breakdown']} />}
      {p.kind === 'block' && <Bidi as="p" className="text-note break-words">{(p.payload as ProposalPayloads['block']).reason}</Bidi>}
      {p.kind === 'suggest-next' && <Bidi as="p" className="text-note break-words">{(p.payload as ProposalPayloads['suggest-next']).why} Applying puts it at the top of To do; starting it stays your click.</Bidi>}
      {p.kind === 'suggest-agent' && <Bidi as="p" className="text-note break-words">{(p.payload as ProposalPayloads['suggest-agent']).why}</Bidi>}
      {error && <p role="alert" className="text-note text-bad break-words">{error}</p>}
      <div className="flex flex-wrap gap-1.5">
        {write?.stage !== 'questions' && <Button tone="primary" icon={Check} busy={busy === 'apply'} onClick={() => void run('apply', () => boardApi.apply(projectId, p.id, edited))}>Apply</Button>}
        <Button tone="quiet" icon={X} busy={busy === 'dismiss'} onClick={() => void run('dismiss', () => boardApi.dismiss(projectId, p.id))}>Dismiss</Button>
      </div>
    </li>
  );
}

function Breakdown({ b }: { b: ProposalPayloads['breakdown'] }) {
  return (
    <div className="space-y-1">
      <ol className="list-decimal space-y-1 ps-5 text-note">
        {b.cards.map((c, i) => (
          <li key={i} className="break-words"><Bidi>{c.title}</Bidi>{c.criteria.length > 0 && <span className="text-muted"> · done when <Bidi>{c.criteria.join('; ')}</Bidi></span>}{c.dependsOn.length > 0 && <span className="text-faint"> · after {c.dependsOn.map((d) => d + 1).join(', ')}</span>}</li>
        ))}
      </ol>
      {b.dropped.length > 0 && <p className="text-note text-muted break-words">Left out: {b.dropped.join(' ')}</p>}
    </div>
  );
}
