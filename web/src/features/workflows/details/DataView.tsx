import { useState } from 'react';
import { settings } from '../../../shared/settings.ts';
import { cx } from '../../../shared/ui.tsx';
import { useInsertTarget } from './insertTarget.ts';
import { show, type PickValue } from './valuePicker.ts';

const sampleText = (v: unknown) => show(v, settings.builderPreviewChars);

function Row({ row }: { row: PickValue }) {
  const target = useInsertTarget();
  const has = row.sample !== undefined;
  const body = (
    <>
      <span className="flex min-w-0 items-baseline gap-2">
        <code className="truncate font-mono text-note font-medium text-ink">{row.ref}</code>
        <span className="shrink-0 text-note text-faint">{row.type}{row.from ? `, from ${row.from}` : ', run input'}</span>
      </span>
      {has && <span title={sampleText(row.sample)} className="mt-0.5 line-clamp-2 break-words font-mono text-note text-muted">{sampleText(row.sample)}</span>}
    </>
  );
  const look = 'block w-full rounded-box border border-rule bg-paper px-2.5 py-1.5 text-start';
  return target.armed
    ? <button type="button" draggable data-row={row.ref} onMouseDown={(e) => e.preventDefault()} onDragStart={(e) => e.dataTransfer.setData('text/plain', row.ref)} onClick={() => target.insert(row.ref)} className={cx(look, 'hover:border-live')}>{body}</button>
    : <div draggable data-row={row.ref} onDragStart={(e) => e.dataTransfer.setData('text/plain', row.ref)} className={look}>{body}</div>;
}

// The same data two ways: its fields one by one, or as the JSON a run would hold.
export function DataView({ rows, raw, none, switchable = true }: { rows: PickValue[]; raw: unknown; none: string; switchable?: boolean }) {
  const [view, setView] = useState<'fields' | 'json'>('fields');
  if (rows.length === 0) return <p className="text-note text-muted">{none}</p>;
  return (
    <div className="space-y-2">
      {switchable && (
        <div role="group" aria-label="View as" className="inline-flex rounded-box border border-rule-strong bg-sunk p-0.5">
          {([['fields', 'Fields'], ['json', 'JSON']] as const).map(([v, text]) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
              className={cx('h-6 rounded-cell px-2.5 text-note font-medium', view === v ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>{text}</button>
          ))}
        </div>
      )}
      {view === 'fields'
        ? <ul className="space-y-1.5">{rows.map((r) => <li key={r.ref}><Row row={r} /></li>)}</ul>
        : <pre dir="ltr" className="max-h-80 overflow-auto rounded-box bg-sunk p-2.5 font-mono text-note whitespace-pre-wrap">{JSON.stringify(raw, null, 2)}</pre>}
    </div>
  );
}
