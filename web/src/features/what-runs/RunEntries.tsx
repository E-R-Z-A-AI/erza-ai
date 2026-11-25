import type { RunEntry } from '../../../../contracts/api.ts';
import { Bidi } from '../../shared/ui.tsx';
import { RUN_GROUPS } from './looks.ts';

// Entries grouped by kind; "Known" is said in words on each row, never by colour alone.
export function RunEntries({ entries, truncated }: { entries: RunEntry[]; truncated?: boolean }) {
  return (
    <div className="space-y-3">
      {RUN_GROUPS.map(({ kind, title }) => {
        const rows = entries.filter((e) => e.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} aria-label={title}>
            <h3 className="text-note font-semibold text-muted">{title}</h3>
            <ul className="mt-1 divide-y divide-rule rounded-box border border-rule">
              {rows.map((e, i) => (
                <li key={i} className="space-y-1 px-3 py-2 text-note">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="min-w-0 rounded-cell bg-sunk px-1.5 py-0.5 font-mono break-all">{e.where}</span>
                    {kind !== 'instructions' && <span className="shrink-0 text-meta text-muted">{e.known ? 'Part of the kit' : 'New to ERZA'}</span>}
                  </div>
                  {e.detail && <Bidi className="block text-muted">{e.detail}</Bidi>}
                  <code className="block max-h-24 overflow-y-auto break-all whitespace-pre-wrap" dir="auto">{e.runs}</code>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {truncated && <p className="text-meta text-muted">More entries exist than are listed here.</p>}
    </div>
  );
}
