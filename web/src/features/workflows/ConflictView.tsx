import { CopyButton } from '../../shared/CopyButton.tsx';
import { Button, Notice, Panel, cx } from '../../shared/ui.tsx';
import type { Conflict } from './useDraft.ts';
import type { Doc } from './model.ts';

type Mark = 'same' | 'different' | 'only';
const marks = (a: Doc, b: Doc): Map<string, Mark> => new Map(a.def.nodes.map((n) => {
  const other = b.def.nodes.find((m) => m.id === n.id);
  return [n.id, !other ? 'only' : JSON.stringify(other) === JSON.stringify(n) ? 'same' : 'different'] as const;
}));
const SAY: Record<Mark, string> = { same: '', different: 'differs', only: 'only in this version' };

function Side({ title, doc, against }: { title: string; doc: Doc; against: Doc }) {
  const m = marks(doc, against);
  return (
    <section aria-label={title} className="min-w-0 space-y-2 rounded-panel border border-rule p-3">
      <h3 className="text-heading font-semibold">{title}</h3>
      <p className="text-note text-muted">{doc.def.nodes.length} steps, {doc.def.edges.length} connections</p>
      <ul className="space-y-1">
        {doc.def.nodes.map((n) => (
          <li key={n.id} className="flex flex-wrap items-baseline gap-x-2 text-body">
            <span className="font-medium">{n.id}</span><span className="text-note text-muted">{n.type}</span>
            {m.get(n.id) !== 'same' && <span className={cx('text-note', m.get(n.id) === 'only' ? 'text-live' : 'text-warn')}>{SAY[m.get(n.id)!]}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ConflictView({ conflict, onTheirs, onMine }: { conflict: Conflict; onTheirs: () => void; onMine: () => void }) {
  return (
    <Panel label="Conflict" title="Someone else saved this draft first" className="space-y-4 p-4">
      <Notice tone="warn" title="Nothing has been overwritten">Your changes are shown beside the saved draft. Choose which one to keep; copy yours first if you want both.</Notice>
      <div className="grid gap-3 md:grid-cols-2">
        <Side title="Your version" doc={conflict.mine} against={conflict.theirs.doc} />
        <Side title="The saved version" doc={conflict.theirs.doc} against={conflict.mine} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="primary" onClick={onMine}>Keep mine and replace the saved one</Button>
        <Button onClick={onTheirs}>Use the saved one</Button>
        <CopyButton text={JSON.stringify(conflict.mine.def, null, 2)} label="Copy my version as JSON" />
      </div>
    </Panel>
  );
}
