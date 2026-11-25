import { ChevronRight, Database, RefreshCw, Waypoints } from 'lucide-react';
import type { KnowledgeIndexState, KnowledgeSkip } from '../../../../contracts/api.ts';
import { duration, plural, when } from '../../shared/format.ts';
import { Button, Notice, PathText } from '../../shared/ui.tsx';

function SkipList({ title, items, total }: { title: string; items: KnowledgeSkip[]; total: number }) {
  return (
    <details className="group/skip">
      <summary className="flex cursor-pointer items-center gap-1 text-meta font-medium text-muted select-none hover:text-ink">
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open/skip:rotate-90 rtl:-scale-x-100" />
        {total === items.length ? `${title} (${total})` : `${title} (first ${items.length} of ${total})`}
      </summary>
      <ul className="mt-1.5 max-h-72 divide-y divide-rule overflow-auto rounded-box border border-rule bg-sunk">
        {items.map((s) => (
          <li key={s.path} className="flex flex-col gap-0.5 px-3 py-1.5 sm:flex-row sm:items-baseline sm:gap-3">
            <span className="flex min-w-0 flex-1"><PathText path={s.path} /></span>
            <span className="text-meta text-muted">{s.reason}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export const meaningShare = (state: KnowledgeIndexState): number | null =>
  state.semantic ? (state.semantic.passages ? Math.floor((state.semantic.vectors / state.semantic.passages) * 100) : 0) : null;

// One quiet line that says how complete the index is; the lists of what was skipped open on demand.
export function IndexStatus({ state, busy, onReindex, onModels }: { state: KnowledgeIndexState; busy: boolean; onReindex: () => void; onModels: () => void }) {
  const share = meaningShare(state);
  const { media } = state;
  return (
    <div className="space-y-2">
      {state.semantic?.error && <Notice tone="warn" title="Search by meaning paused">{state.semantic.error} — word search works as before; Refresh to try again.</Notice>}
      {state.truncated && <Notice tone="warn" title="Large folder">Only part of the folder was read, top folders first, so some deep files are not searched.</Notice>}
      <div className="flex flex-col items-start gap-1 sm:flex-row sm:gap-2">
        <details className="group/status w-full min-w-0 sm:flex-1">
          <summary className="flex cursor-pointer items-start gap-1.5 py-1.5 text-meta text-muted select-none hover:text-ink">
            <ChevronRight aria-hidden className="mt-0.5 size-3.5 shrink-0 transition-transform group-open/status:rotate-90 rtl:-scale-x-100" />
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Database aria-hidden className="size-3.5" />
              {state.indexedAt ? `${plural(state.files, 'file')} indexed · checked ${when(state.indexedAt)}` : 'Not indexed yet: the first search reads the documents'}
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Waypoints aria-hidden className="size-3.5" />
              {share === null ? 'Search by meaning off' : share >= 100 ? 'Search by meaning on' : `Search by meaning on · ${share}% ready`}
            </span>
            {state.skippedTotal > 0 && <span className="tabular-nums">{state.skippedTotal} not searchable</span>}
            </span>
          </summary>
          <div className="space-y-2 pt-1 pb-2 ps-5">
            {state.indexedAt && <p className="text-meta text-muted tabular-nums">{plural(state.passages, 'passage')} from {plural(state.files, 'file')}{state.durationMs !== null && `, last read in ${duration(state.durationMs)}`}.</p>}
            {share === null
              ? <p className="text-meta text-muted">Search by meaning finds passages close to a question even without its words, across Arabic and English. <button type="button" className="text-live underline-offset-2 hover:underline" onClick={onModels}>Set up embeddings in Models</button></p>
              : share < 100 && <p className="text-meta text-muted tabular-nums">{share}% of passages are indexed for meaning; the rest are found by their words until they are.</p>}
            {(media.ocr > 0 || media.transcribed > 0 || media.skippedTotal > 0) && <p className="text-meta text-muted tabular-nums">{plural(media.ocr, 'file')} read by OCR · {media.transcribed} transcribed · {media.skippedTotal} not read yet</p>}
            {state.skippedTotal > 0 && <SkipList title="Skipped files" items={state.skipped} total={state.skippedTotal} />}
            {media.skippedTotal > 0 && <SkipList title="Images, PDFs and recordings not read" items={media.skipped} total={media.skippedTotal} />}
          </div>
        </details>
        <Button tone="quiet" icon={RefreshCw} busy={busy} onClick={onReindex} title="Reads the project's documents again">Refresh</Button>
      </div>
    </div>
  );
}
