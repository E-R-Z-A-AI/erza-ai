import { FileText, RotateCcw } from 'lucide-react';
import type { PersonalAnswer } from '../../../../contracts/api.ts';
import type { Citation } from '../../../../contracts/workflow-chat.ts';
import { Bidi, Button, cx } from '../../shared/ui.tsx';
import { attachSources } from '../knowledge/index.ts';
import { Citations } from './Citations.tsx';
import { PersonalSources } from './PersonalSources.tsx';

export interface Turn { asked: string; answered: string; sources: string[]; projectId: string | null; personal?: PersonalAnswer; citations?: Citation[] }
type Go = (view: string, projectId?: string | null) => void;

// What an answer was drawn from, each one a way to it: memory and the project open their screens, a file opens a new chat with it attached.
export function Sources({ turn, onGo }: { turn: Turn; onGo: Go }) {
  return (
    <ul aria-label="Where this answer came from" className="flex flex-wrap items-center gap-1.5 text-meta">
      <li className="text-faint">From</li>
      {turn.sources.map((s) => {
        const file = s !== 'memory' && s !== 'project';
        const go = s === 'memory' ? () => onGo('memory') : s === 'project' ? () => onGo('overview', turn.projectId) : () => turn.projectId && attachSources(turn.projectId, [{ path: s }], onGo);
        return (
          <li key={s}>
            <button type="button" onClick={go} disabled={file && !turn.projectId} title={file ? 'Start a chat with this file attached' : undefined}
              className="inline-flex max-w-72 items-center gap-1 rounded-full bg-bubble-hi px-2.5 py-0.5 text-muted transition-colors hover:bg-bubble-press hover:text-ink disabled:opacity-50">
              {file ? <FileText aria-hidden className="size-3.5 shrink-0" /> : null}<Bidi className={cx('truncate', file && 'font-mono')}>{s === 'memory' ? 'Memory' : s === 'project' ? 'The project' : s}</Bidi>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const ASKED = 'msg-in m-0 max-w-[82%] self-end rounded-[16px_16px_4px_16px] bg-user px-[15px] py-[11px] text-body whitespace-pre-wrap text-ink';

export function Thread({ turns, sent = null, onGo, onReset }: { turns: Turn[]; sent?: { text: string; waiting: boolean } | null; onGo: Go; onReset: () => void }) {
  if (!turns.length && !sent) return null;
  return (
    <>
      <ol aria-label="Your conversation with ERZA" className="m-0 flex list-none flex-col gap-2.5 p-0">
        {turns.map((t, i) => (
          <li key={i} className="flex flex-col gap-2.5">
            <Bidi as="p" className={ASKED}>{t.asked}</Bidi>
            <div role={i === turns.length - 1 ? 'status' : undefined} className="msg-in max-w-[92%] space-y-2 self-start rounded-[16px_16px_16px_4px] bg-bubble px-[15px] py-[11px] max-[760px]:max-w-full">
              <Bidi as="p" className="m-0 text-body whitespace-pre-wrap text-ink">{t.answered}</Bidi>
              {t.sources.length > 0 && <Sources turn={t} onGo={onGo} />}
              {t.personal && <PersonalSources answer={t.personal} onGo={onGo} />}
              {t.citations && <Citations citations={t.citations} />}
            </div>
          </li>
        ))}
        {sent && (
          <li className="flex flex-col gap-2.5">
            <Bidi as="p" className={ASKED}>{sent.text}</Bidi>
            {sent.waiting && <p role="status" className="msg-in m-0 self-start rounded-[16px_16px_16px_4px] bg-bubble px-[15px] py-[11px] text-body text-muted motion-safe:animate-pulse">Thinking…</p>}
          </li>
        )}
      </ol>
      {turns.length > 0 && <Button tone="quiet" icon={RotateCcw} className="self-start" onClick={onReset}>New conversation</Button>}
    </>
  );
}
