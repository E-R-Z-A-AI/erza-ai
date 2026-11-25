import { AlertTriangle, CheckCircle2, CircleDashed, Download, ExternalLink, Loader2, SkipForward, Undo2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CheckState, SetupRow } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { Button, StateCell } from '../../shared/ui.tsx';
import type { CommandAsk } from './CommandDialog.tsx';
import type { SetupWords } from './words.ts';

const LOOK: Record<CheckState, Omit<StateLook, 'label'>> = {
  pass: { tone: 'ok', icon: CheckCircle2 }, warn: { tone: 'warn', icon: AlertTriangle }, skip: { tone: 'neutral', icon: CircleDashed }, fail: { tone: 'bad', icon: XCircle },
};
const WAITING = (label: string): StateLook => ({ tone: 'live', icon: Loader2, spin: true, label });
export const lookOfRow = (state: CheckState, label: string): StateLook => ({ ...LOOK[state], label });

// The install page is the same second choice as the install button beside it, so it looks like one.
const QUIET_LINK = 'inline-flex h-8 items-center gap-1.5 rounded-full border border-transparent px-3.5 text-meta font-medium text-muted hover:bg-bubble-hi hover:text-ink';
export const LINK = 'inline-flex items-center gap-1 text-note font-medium text-live hover:underline';

export function rowWords(w: SetupWords, row: SetupRow) {
  const own = w.rows[row.id];
  return { name: own?.name ?? row.label, what: own?.what ?? w.agent.what, without: own?.without ?? w.agent.without };
}

export const installAsk = (w: SetupWords, row: SetupRow, name: string): CommandAsk | null =>
  row.install?.command ? { id: row.id, title: w.confirm.title(name), command: row.install.command, route: `/api/setup/install/${encodeURIComponent(row.id)}`, elevates: row.install.elevates, kind: 'install' } : null;

// One program: its state in words and colour, what it is for, and, when it is not ready, what is lost without it, the exact line that gets it, and the way to get it.
// installLabel: the install is a second choice here (an agent that ships with ERZA), so it is not the primary button.
export function SetupRowView({ row, w, stateLabel, installLabel, command, waiting, skipped, onSkip, onAsk, extra }: {
  row: SetupRow; w: SetupWords; stateLabel?: string; installLabel?: string; command?: string; waiting: boolean; skipped: boolean; onSkip: (skip: boolean) => void; onAsk: (ask: CommandAsk) => void; extra?: ReactNode;
}) {
  const { name, what, without } = rowWords(w, row);
  const ask = installAsk(w, row, name);
  const open = row.state !== 'pass';
  const shows = command ?? ask?.command;
  const look = waiting && open ? WAITING(w.waiting) : lookOfRow(skipped && open ? 'skip' : row.state, skipped && open ? w.skipped : stateLabel ?? w.state[row.state]);
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_16rem] space-y-0.5">
          <h3 className="flex flex-wrap items-baseline gap-x-2 text-item font-semibold">
            <span dir="auto">{name}</span>
            <span className="text-caption font-normal text-faint">{w.need[row.need]}</span>
          </h3>
          <p className="text-note text-muted">{what}</p>
          {row.detail && <Detail w={w} text={row.detail} />}
        </div>
        <StateCell size="sm" look={look} />
      </div>
      {open && !skipped && !waiting && (
        <div className="space-y-3 rounded-2xl bg-bubble px-4 py-3.5">
          <p className="text-note text-ink"><span className="font-semibold">{w.withoutIt}</span> {without}</p>
          {shows && (
            <p className="flex min-w-0 items-start gap-2">
              <span className="shrink-0 pt-1 text-caption text-faint">{w.runs}</span>
              <code dir="ltr" className="min-w-0 rounded-lg bg-sunk px-2 py-1 text-start font-mono text-meta whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{shows}</code>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {extra}
            {ask && <Button tone={installLabel ? 'quiet' : 'default'} icon={Download} onClick={() => onAsk(ask)}>{installLabel ?? w.install}</Button>}
            {row.install && !(ask && installLabel) && <a className={installLabel && !ask ? QUIET_LINK : LINK} href={row.install.page} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />{ask ? w.openPage : installLabel ?? w.openPage}</a>}
            {row.need !== 'optional' && <Button tone="quiet" icon={SkipForward} className="ms-auto rtl:[&>svg]:rotate-180" onClick={() => onSkip(true)}>{w.skip}</Button>}
          </div>
        </div>
      )}
      {open && skipped && row.need !== 'optional' && <Button tone="quiet" icon={Undo2} onClick={() => onSkip(false)}>{w.undo}</Button>}
    </li>
  );
}

function Detail({ w, text }: { w: SetupWords; text: string }) {
  const { say, value } = w.detail(text);
  return <p className="text-caption text-faint">{say}{say && value && ' '}{value && <bdi dir="ltr" className="font-mono [overflow-wrap:anywhere]">{value}</bdi>}</p>;
}
