import { MessageCircleQuestion, Send, X } from 'lucide-react';
import { useState } from 'react';
import type { SessionEvent } from '../../../../contracts/api.ts';
import { Bidi, Button, INPUT } from '../../shared/ui.tsx';

type Approval = Extract<SessionEvent, { kind: 'approval' }>;

const OTHER = '\u0000other';

export function Answered({ event: e }: { event: Approval }) {
  if (!e.answers) return null;
  return (
    <dl aria-label="Your answers" className="w-full space-y-0.5 ps-1 text-note">
      {Object.entries(e.answers).map(([q, a]) => <div key={q}><dt className="inline text-muted">{q} </dt><dd className="inline font-medium"><Bidi>{a}</Bidi></dd></div>)}
    </dl>
  );
}

export function AskQuestions({ event: e, busy, onAnswer, onSkip }: { event: Approval; busy: boolean; onAnswer: (answers: Record<string, string>) => void; onSkip: () => void }) {
  const questions = e.questions ?? [];
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const answerOf = (q: (typeof questions)[number]): string => {
    const labels = (picked[q.question] ?? []).filter((l) => l !== OTHER);
    const own = (picked[q.question] ?? []).includes(OTHER) ? (other[q.question] ?? '').trim() : '';
    return [...labels, ...(own ? [own] : [])].join(', ');
  };
  const ready = questions.every((q) => answerOf(q));
  const toggle = (q: (typeof questions)[number], value: string) => setPicked((p) => {
    const now = p[q.question] ?? [];
    return { ...p, [q.question]: q.multiSelect ? (now.includes(value) ? now.filter((v) => v !== value) : [...now, value]) : [value] };
  });
  return (
    <form role="group" aria-label="The agent asks you" className="space-y-3 rounded-panel bg-bubble ring-1 ring-warn/40 ring-inset px-3.5 py-3"
      onSubmit={(ev) => { ev.preventDefault(); if (ready) onAnswer(Object.fromEntries(questions.map((q) => [q.question, answerOf(q)]))); }}>
      <div className="flex items-center gap-2 text-body font-semibold"><MessageCircleQuestion aria-hidden className="size-4 shrink-0 text-warn" />The agent asks you{questions.length > 1 ? ` ${questions.length} questions` : ' a question'}</div>
      {questions.map((q, i) => (
        <fieldset key={q.question} className="min-w-0 space-y-1.5">
          <legend className="text-body font-medium">{q.header && <span className="me-2 rounded-box bg-paper/70 px-1.5 py-0.5 text-meta text-muted">{q.header}</span>}<Bidi>{q.question}</Bidi></legend>
          {q.options.map((o) => (
            <label key={o.label} className="flex cursor-pointer items-start gap-2 text-note">
              <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`q${i}`} className="mt-1" checked={(picked[q.question] ?? []).includes(o.label)} onChange={() => toggle(q, o.label)} />
              <span><span className="font-medium"><Bidi>{o.label}</Bidi></span>{o.description && <span className="block text-muted"><Bidi>{o.description}</Bidi></span>}</span>
            </label>
          ))}
          <label className="flex items-center gap-2 text-note">
            <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`q${i}`} checked={(picked[q.question] ?? []).includes(OTHER)} onChange={() => toggle(q, OTHER)} aria-label="Other" />
            <span className="text-muted">Other</span>
            <input dir="auto" className={INPUT} aria-label={`Other answer to: ${q.question}`} placeholder="Type your own answer" value={other[q.question] ?? ''}
              onFocus={() => { if (!(picked[q.question] ?? []).includes(OTHER)) toggle(q, OTHER); }} onChange={(ev) => setOther((o) => ({ ...o, [q.question]: ev.target.value }))} />
          </label>
        </fieldset>
      ))}
      <div className="text-meta text-muted">The agent waits until you answer.</div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone="primary" icon={Send} busy={busy} disabled={!ready}>Send answers</Button>
        <Button tone="danger" icon={X} disabled={busy} onClick={onSkip}>Skip</Button>
      </div>
    </form>
  );
}
