import { Hourglass, Unlink } from 'lucide-react';
import type { KnowledgeMapResponse } from '../../../../../contracts/api.ts';
import { plural } from '../../../shared/format.ts';
import { Button, Notice } from '../../../shared/ui.tsx';

// What the map is drawn from and what it is still missing, said plainly before anything is drawn.
export function MapStatus({ data, onModels }: { data: KnowledgeMapResponse; onModels: () => void }) {
  const { overview, semantic, unresolvedImports } = data;
  const totalEdges = Object.values(data.totalByKind).reduce((a, b) => a + b, 0);
  const parts = overview.parts.length;
  const share = semantic && semantic.passages ? Math.floor((semantic.vectors / semantic.passages) * 100) : null;
  return (
    <div className="space-y-2">
      <p className="text-meta text-muted tabular-nums">
        {plural(overview.totalFiles, 'file')}{parts > 0 && ` in ${plural(parts, 'part')}`} · {plural(totalEdges, 'connection')} found between them.
        {' '}Built from the index alone; no model is asked.
      </p>
      {totalEdges === 0 && (
        <Notice tone="neutral" title="No connections found between these files">
          None of them uses, mentions or shares a rare name with another{semantic ? '' : ', and links by similar meaning are off'}.
          The picture shows how the folders divide the files: open a part to see what is in it.
        </Notice>
      )}
      {!semantic && totalEdges > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-meta text-muted">
          Links by similar meaning are off: set up embeddings to add them.
          <Button tone="quiet" onClick={onModels} className="h-6! px-1.5! text-meta!">Open Models</Button>
        </p>
      )}
      {!semantic && totalEdges === 0 && <Button onClick={onModels}>Set up embeddings in Models</Button>}
      {semantic?.error && <Notice tone="warn" title="Links by similar meaning paused">{semantic.error}</Notice>}
      {semantic && !semantic.error && share !== null && share < 100 && (
        <p role="status" className="flex items-center gap-1.5 text-meta text-muted tabular-nums">
          <Hourglass aria-hidden className="size-3.5 shrink-0" />
          Still reading by meaning: {share}% of passages done. Uses, mentions and shared names are complete; links by similar meaning fill in as reading finishes.
        </p>
      )}
      {unresolvedImports > 0 && (
        <p className="flex items-center gap-1.5 text-meta text-muted tabular-nums">
          <Unlink aria-hidden className="size-3.5 shrink-0" />
          {plural(unresolvedImports, 'reference')} in code to a project file matched no indexed file (moved, generated at build time, or not indexed), so {unresolvedImports === 1 ? 'it is' : 'they are'} not drawn.
        </p>
      )}
    </div>
  );
}
