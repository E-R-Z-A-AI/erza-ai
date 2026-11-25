import { Bidi, Details, cx } from '../../shared/ui.tsx';

// lead: a plain sentence about the items; the raw messages then wait under Details.
export function Findings({ title, items, empty, tone, lead }: { title: string; items: string[]; empty: string; tone: 'bad' | 'warn'; lead?: (n: number) => string }) {
  const list = (
    <ul tabIndex={0} aria-label={title} className="max-h-72 divide-y divide-rule overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-live">
      {items.map((item, i) => <li key={i} className="flex gap-2 px-3 py-1.5 text-body"><span aria-hidden className={cx('mt-[7px] size-1.5 shrink-0 rounded-[1px]', tone === 'bad' ? 'bg-bad' : 'bg-warn')} /><Bidi className="min-w-0 break-words">{item}</Bidi></li>)}
    </ul>
  );
  return (
    <div className="overflow-hidden surface rounded-panel">
      <h2 className="border-b border-rule px-3 py-2 text-body font-semibold">{title} <span className="font-normal text-faint">{items.length}</span></h2>
      {items.length === 0 ? <div className="px-3 py-2 text-body text-faint">{empty}</div>
        : lead ? <div className="px-3 py-2"><p className="text-body text-ink">{lead(items.length)}</p><Details className="mt-2">{list}</Details></div>
          : list}
    </div>
  );
}
