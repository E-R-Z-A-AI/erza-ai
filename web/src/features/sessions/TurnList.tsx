import { Bidi, Details } from '../../shared/ui.tsx';
import { turnsOf, type ConversationEntry } from './timeline.ts';

export function TurnList({ entries, onJump }: { entries: ConversationEntry[]; onJump: (key: string) => void }) {
  const turns = turnsOf(entries);
  if (turns.length < 2) return null;
  return (
    <Details label={`Turns (${turns.length})`}>
      <ol aria-label="Turns in this conversation" className="-mt-2 space-y-px">
        {turns.map((t, i) => (
          <li key={t.key}>
            <button type="button" onClick={() => onJump(t.key)} className="flex w-full items-baseline gap-2 rounded-box px-2 py-1.5 text-start text-note text-ink hover:bg-raised">
              <span className="w-5 shrink-0 text-end text-meta text-faint tabular-nums">{i + 1}</span>
              <Bidi className="line-clamp-1 min-w-0">{t.text}</Bidi>
            </button>
          </li>
        ))}
      </ol>
    </Details>
  );
}
