import { CheckCircle2, CircleDashed, MessageSquareText, Save } from 'lucide-react';
import { useState } from 'react';
import type { MemoryResponse } from '../../../../contracts/api.ts';
import { Button, Panel, TEXTAREA, cx } from '../../shared/ui.tsx';
import { profileHints } from './profileHints.ts';
import { TextCheck } from './TextCheck.tsx';

export function ProfileCard({ data, busy, onSave, interview }: { data: MemoryResponse; busy: boolean; onSave: (text: string) => Promise<boolean>; interview: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const value = text ?? data.identity;
  // Counted as sessions are given it, trimmed, so this agrees with the meter beside it.
  const used = value.trim().length;
  const over = used > data.budget.identityChars;
  const hints = profileHints(value);
  const known = hints.filter((h) => h.known).length;
  return (
    <Panel label="About you" title="About you"
      action={<Button icon={MessageSquareText} onClick={interview} title="Starts a conversation in your personal space">{data.identity.trim() ? 'Improve it with an interview' : 'Write it with an interview'}</Button>}>
      <div className="grid grid-cols-1 gap-5 p-4 md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="min-w-0 space-y-3">
          <p className="max-w-[72ch] text-body text-muted">
            Every chat reads this first. Write it here, or let an agent interview you: seven questions, one at a time, a draft you correct, and a write you approve.
          </p>
          <textarea aria-label="About you" value={value} onChange={(e) => setText(e.target.value)} rows={9} dir="auto"
            placeholder={'## Who I am\nI run a small studio and write in Arabic and English.\n\n## How I communicate\nBe direct; challenge my plans before carrying them out.\n\n## Rules\nNever send or publish anything without showing me a draft first.'}
            className={TEXTAREA} />
          <TextCheck text={value} onClean={setText} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={cx('text-meta', over ? 'font-semibold text-bad' : 'text-faint')}>{used.toLocaleString()} of {data.budget.identityChars.toLocaleString()} characters{over && ': chats are given no more than that'}</span>
            <Button icon={Save} busy={busy} disabled={text === null || text === data.identity || over} onClick={() => void onSave(value).then((ok) => ok && setText(null))}>Save profile</Button>
          </div>
        </div>
        <section aria-label="What an agent knows about you" className="min-w-0 space-y-3 md:border-s md:border-rule md:ps-5">
          <h3 className="text-caption font-semibold text-muted">What an agent knows <span className="font-normal text-faint">{known} of {hints.length}</span></h3>
          <ul className="space-y-3">
            {hints.map((h) => {
              const Icon = h.known ? CheckCircle2 : CircleDashed;
              return (
                <li key={h.id} className="flex gap-2">
                  <Icon aria-hidden strokeWidth={2.25} className={cx('mt-0.5 size-4 shrink-0', h.known ? 'text-ok' : 'text-faint')} />
                  <div className="min-w-0">
                    <div className="text-body font-medium text-ink">{h.label}<span className="sr-only">: {h.known ? 'written' : 'missing'}</span></div>
                    {!h.known && <div className="text-meta text-muted">Missing. {h.ask}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-meta text-faint">Checked by headings and words in your text, so it is a hint, not a judgement.</p>
        </section>
      </div>
    </Panel>
  );
}
