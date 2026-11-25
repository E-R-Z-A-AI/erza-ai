import { ChevronRight, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import type { Artifact, ArtifactOutputsResponse, OutputFile, OutputTurn } from '../../../../contracts/api.ts';
import { bytes, plural } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import { SESSION, lookOf } from '../../shared/status.ts';
import { Bidi, Button, Details, PathText, StateCell, StateText, When, cx } from '../../shared/ui.tsx';
import { dirOf, nameOf } from './grouping.ts';
import { CHANGE, fileLook } from './looks.ts';
import { sessionBlocks, tally, type SessionBlock } from './lately.ts';
import { moveFocus } from './rows.ts';

const firstLine = (text: string) => text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? text;

function Row({ file, turn, selected, comments, onOpen }: { file: OutputFile; turn: OutputTurn; selected: boolean; comments: number; onOpen: (f: OutputFile, t: OutputTurn) => void }) {
  const look = fileLook(file);
  const body = (
    <>
      <StateCell look={look} size="sm" className="justify-self-start" />
      <span className="min-w-0">
        <Bidi className={cx('block truncate text-body font-medium', file.change === 'deleted' ? 'text-muted line-through decoration-faint' : 'text-ink')}>{nameOf(file.path)}</Bidi>
        <span dir="auto" className="bidi block truncate font-mono text-label text-faint" title={file.path}>{dirOf(file.path) || 'top folder'}{file.sensitive ? ' · holds credentials, never shown' : file.edited ? ' · changed again since' : ''}</span>
      </span>
      {comments > 0 ? <span className="inline-flex items-center gap-1 text-meta text-muted tabular-nums" title={plural(comments, 'open comment')}><MessageSquare aria-hidden className="size-3.5" />{comments}<span className="sr-only"> open comments</span></span> : <span />}
      <span className="hidden text-end text-label text-faint tabular-nums @2xl:block">{file.artifact && <>{bytes(file.artifact.bytes)} · <When at={file.artifact.modifiedAt} /></>}</span>
    </>
  );
  const grid = 'grid w-full grid-cols-[6.75rem_minmax(0,1fr)_auto] @2xl:grid-cols-[6.75rem_minmax(0,1fr)_auto_10rem] items-center gap-x-2.5 px-4 py-1.5 text-start';
  if (file.sensitive) return <li className={cx(grid, 'opacity-80')}>{body}</li>;
  return (
    <li className="relative">
      {selected && <span aria-hidden className="absolute inset-y-1 start-0 w-0.5 bg-live" />}
      <button type="button" data-file-row onClick={() => onOpen(file, turn)} aria-label={`${file.path}, ${look.label}`} aria-current={selected || undefined}
        className={cx(grid, 'transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live', selected ? 'bg-live-soft' : 'hover:bg-raised')}>
        {body}
      </button>
    </li>
  );
}

function Turn({ turn, selected, counts, onOpen }: { turn: OutputTurn; selected: string | null; counts: Map<string, number>; onOpen: (f: OutputFile, t: OutputTurn) => void }) {
  const [all, setAll] = useState(false);
  const limit = settings.artifactTurnFiles;
  const shown = all ? turn.files : turn.files.slice(0, limit);
  return (
    <div className="border-t border-rule first:border-t-0">
      <div className="flex items-baseline gap-2 px-4 pt-2.5 pb-1">
        <span className="shrink-0 text-label font-medium text-faint tabular-nums">Turn {turn.turn}</span>
        <Bidi className="min-w-0 truncate text-note text-muted" >{firstLine(turn.asked)}</Bidi>
        <span className="ms-auto shrink-0 text-label text-faint"><When at={turn.at} /></span>
      </div>
      {turn.files.length > limit && (
        <p className="px-4 pb-1 text-label text-faint">{tally(turn.files).map(([k, n]) => `${n.toLocaleString()} ${k === 'observed' ? 'seen' : CHANGE[k].label.toLowerCase()}`).join(' · ')}</p>
      )}
      <ul className="pb-1.5">{shown.map((f) => <Row key={f.path} file={f} turn={turn} selected={selected === f.path} comments={counts.get(f.path) ?? 0} onOpen={onOpen} />)}</ul>
      {turn.files.length > limit && (
        <button type="button" onClick={() => setAll(!all)} className="mx-4 mb-2.5 text-meta font-medium text-live hover:underline">
          {all ? 'Show fewer' : `Show all ${turn.files.length.toLocaleString()} files`}
        </button>
      )}
    </div>
  );
}

function Session({ block, selected, counts, onOpen, onReview }: { block: SessionBlock; selected: string | null; counts: Map<string, number>; onOpen: (f: OutputFile, t: OutputTurn) => void; onReview: (b: SessionBlock) => void }) {
  const files = block.turns.reduce((n, t) => n + t.files.length, 0);
  const open = block.turns.reduce((n, t) => n + t.files.reduce((m, f) => m + (counts.get(f.path) ?? 0), 0), 0);
  return (
    <section aria-label={`Outputs of ${block.title}`} className="@container overflow-hidden surface rounded-panel">
      <header className="space-y-1 px-4 pt-3 pb-2.5">
        <h3 className="text-item font-semibold text-ink"><Bidi className="line-clamp-2">{block.title}</Bidi></h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-muted">
          <StateText look={lookOf(SESSION, block.status)} /><span aria-hidden>·</span><span>{plural(files, 'file')}</span><span aria-hidden>·</span><When at={block.at} />
          <Button tone={open ? 'default' : 'quiet'} icon={open ? MessageSquare : ChevronRight} className="ms-auto h-7! px-2.5! text-meta!" onClick={() => onReview(block)}>
            {open ? `Review ${plural(open, 'comment')}` : 'Review'}
          </Button>
        </div>
      </header>
      {block.turns.map((t) => <Turn key={t.turn} turn={t} selected={selected} counts={counts} onOpen={onOpen} />)}
    </section>
  );
}

function YourFiles({ files, total, open, selected, onOpen }: { files: Artifact[]; total: number; open: boolean; selected: string | null; onOpen: (a: Artifact) => void }) {
  if (!total) return null;
  return (
    <details open={open} className="group">
      <summary className="flex cursor-pointer items-baseline gap-2 text-note font-medium text-muted select-none hover:text-ink">
        <ChevronRight aria-hidden className="size-4 self-center transition-transform group-open:rotate-90 rtl:-scale-x-100" />
        Your own files<span className="font-normal text-faint tabular-nums">{total.toLocaleString()}</span>
      </summary>
      <p className="mt-1 ps-5 text-meta text-faint">Changed outside every chat's turn, newest first.</p>
      <ul className="mt-2 divide-y divide-rule rounded-panel border border-rule">
        {files.map((a) => (
          <li key={a.path}>
            <button type="button" data-file-row onClick={() => onOpen(a)} aria-current={selected === a.path || undefined} aria-label={a.path}
              className={cx('flex w-full items-baseline gap-3 px-4 py-1.5 text-start transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live', selected === a.path ? 'bg-live-soft' : 'hover:bg-raised')}>
              <PathText path={a.path} className="flex-1" />
              <When at={a.modifiedAt} className="shrink-0 text-label text-faint" />
            </button>
          </li>
        ))}
      </ul>
      {total > files.length && <p className="mt-1.5 text-meta text-faint">The newest {files.length} are listed; All files has the rest.</p>}
    </details>
  );
}

export function Lately({ data, counts, selected, onOpen, onOpenYours, onReview }: {
  data: ArtifactOutputsResponse; counts: Map<string, number>; selected: string | null;
  onOpen: (f: OutputFile, t: OutputTurn) => void; onOpenYours: (a: Artifact) => void; onReview: (b: SessionBlock) => void;
}) {
  const blocks = sessionBlocks(data.turns);
  return (
    <div className="space-y-4" onKeyDown={moveFocus}>
      {blocks.map((b) => <Session key={b.sessionId} block={b} selected={selected} counts={counts} onOpen={onOpen} onReview={onReview} />)}
      {data.more > 0 && (
        <div className="space-y-1.5">
          <p className="text-meta text-muted">{plural(data.more, 'older turn')} with outputs {data.more === 1 ? 'is' : 'are'} not listed here; All files has every file.</p>
          <Details className="border-0 pt-0">
            <p className="text-meta text-muted">The turn limit is set in Settings › Advanced.<code className="block">Setting: ACC_ARTIFACT_OUTPUT_TURNS</code></p>
          </Details>
        </div>
      )}
      <YourFiles files={data.yours} total={data.yoursTotal} open={!blocks.length} selected={selected} onOpen={onOpenYours} />
    </div>
  );
}
