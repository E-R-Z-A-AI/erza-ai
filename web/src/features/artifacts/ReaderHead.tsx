import { ArrowUpRight, X } from 'lucide-react';
import type { Artifact, OutputFile, OutputTurn } from '../../../../contracts/api.ts';
import { kindOf } from '../../shared/fileKind.ts';
import { bytes } from '../../shared/format.ts';
import { Bidi, Button, StateCell, When } from '../../shared/ui.tsx';
import { dirOf, nameOf } from './grouping.ts';
import { fileLook } from './looks.ts';

// Who made the file, in words, and the way back to the turn that did.
function madeBy(a: Artifact, turn: OutputTurn | null, file: OutputFile | null) {
  if (turn && file && !file.observed) return <>Written by <Bidi className="font-medium text-ink">{turn.title}</Bidi>, turn {turn.turn}{file.edited ? ', and changed again since by someone else' : ''}.</>;
  if (turn) return <>Changed while <Bidi className="font-medium text-ink">{turn.title}</Bidi> ran, turn {turn.turn}; no file tool reported writing it.</>;
  if (a.origin.session) return <>Last changed while <Bidi className="font-medium text-ink">{a.origin.session.title}</Bidi> ran.</>;
  return <>Yours: no chat's turn changed it.</>;
}

export function ReaderHead({ artifact: a, turn, file, onOpenTurn, onClose }: {
  artifact: Artifact; turn: OutputTurn | null; file: OutputFile | null; onOpenTurn: (() => void) | null; onClose: () => void;
}) {
  const Icon = kindOf(a.type).icon;
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <Icon aria-hidden className="mt-1 size-5 shrink-0 text-faint" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="display text-title-lg font-semibold break-words text-ink"><Bidi>{nameOf(a.path)}</Bidi></h2>
          <div dir="auto" className="bidi font-mono text-meta break-all text-faint">{dirOf(a.path) || 'top folder'}</div>
        </div>
        <Button tone="quiet" icon={X} onClick={onClose} aria-label="Close the file" className="-me-1 shrink-0 px-2!" />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 ps-8 text-meta text-muted">
        {file && <StateCell look={fileLook(file)} size="sm" />}
        <span className="min-w-0">{madeBy(a, turn, file)}</span>
        {file?.change === 'deleted' ? <When at={turn?.at ?? a.modifiedAt} className="text-faint" /> : <span className="text-faint tabular-nums">{bytes(a.bytes)} · <When at={a.modifiedAt} /></span>}
        {onOpenTurn && <button type="button" onClick={onOpenTurn} className="inline-flex items-center gap-0.5 font-medium text-live hover:underline">Open the conversation at turn {turn?.turn}<ArrowUpRight aria-hidden className="size-3.5 rtl:-scale-x-100" /></button>}
      </div>
    </div>
  );
}
