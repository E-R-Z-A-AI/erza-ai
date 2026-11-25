import { useState } from 'react';
import type { ImportPreview } from '../../../../../contracts/exchange.ts';
import { PRIORITY_LABEL } from '../CardBadges.tsx';
import { STATUS_WORDS } from '../columns.ts';
import { Bidi, Notice } from '../../../shared/ui.tsx';

const SKIP_WORDS: Record<ImportPreview['skipped'][number]['code'], string> = {
  'no-title': 'No title', 'bad-status': 'Unknown status', 'bad-field': 'A field is not allowed', cycle: 'Waits in a circle', 'too-long': 'Too many items', 'parent-missing': 'Parent not found', 'over-limit': 'Board is full',
};
const SHOWN = 8;

// What would be created, and what would not and why. Nothing exists until the person confirms.
export function PreviewReport({ preview, update, onUpdate }: { preview: ImportPreview; update: Set<string>; onUpdate: (ids: Set<string>) => void }) {
  const [all, setAll] = useState(false);
  const rows = [...preview.epics.map((c) => ({ c, epic: true })), ...preview.cards.map((c) => ({ c, epic: false }))];
  const toggle = (id: string) => { const next = new Set(update); if (next.has(id)) next.delete(id); else next.add(id); onUpdate(next); };
  return (
    <div className="space-y-3">
      <p className="text-body text-ink" role="status">
        {preview.accepted} of {preview.rows} {preview.rows === 1 ? 'row' : 'rows'} will become cards. {preview.skipped.length > 0 && <>{preview.skipped.length} will be skipped. </>}
        {preview.asReview > 0 && <>{preview.asReview} will arrive in Review.</>}
      </p>
      {preview.truncated > 0 && <p className="text-note text-muted">{preview.truncated} long {preview.truncated === 1 ? 'text was' : 'texts were'} shortened to fit.</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-note">
            <caption className="sr-only">Cards the file would create</caption>
            <thead className="text-faint"><tr><th scope="col" className="py-1 pe-3 font-medium">Title</th><th scope="col" className="py-1 pe-3 font-medium">Lands in</th><th scope="col" className="py-1 font-medium">Priority</th></tr></thead>
            <tbody>
              {(all ? rows : rows.slice(0, SHOWN)).map(({ c, epic }, i) => (
                <tr key={i} className="border-t border-rule align-top">
                  <td className="py-1 pe-3 text-ink [overflow-wrap:anywhere]"><Bidi>{c.title}</Bidi>{epic && <span className="ms-1 text-faint">(epic)</span>}</td>
                  <td className="py-1 pe-3 text-muted">{STATUS_WORDS[c.status ?? 'todo']}</td>
                  <td className="py-1 text-muted">{PRIORITY_LABEL[c.priority ?? 'none']}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > SHOWN && <button type="button" className="mt-1 text-note text-live underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
        </div>
      )}
      {preview.skipped.length > 0 && (
        <Notice tone="warn" title="Rows that will be skipped">
          <ul className="mt-1 space-y-1">
            {preview.skipped.slice(0, SHOWN).map((s) => <li key={`${s.row}-${s.code}`}><strong className="font-medium">Row {s.row}, {SKIP_WORDS[s.code].toLowerCase()}.</strong> <Bidi>{s.text}</Bidi></li>)}
            {preview.skipped.length > SHOWN && <li>and {preview.skipped.length - SHOWN} more.</li>}
          </ul>
        </Notice>
      )}
      {preview.warnings.length > 0 && (
        <details className="text-note text-muted"><summary className="cursor-pointer">{preview.warnings.length} {preview.warnings.length === 1 ? 'note' : 'notes'} about the file</summary>
          <ul className="mt-1 list-disc space-y-1 ps-5">{preview.warnings.slice(0, SHOWN * 4).map((w, i) => <li key={i}><Bidi>{w}</Bidi></li>)}</ul>
        </details>
      )}
      {preview.duplicates.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="text-body font-medium text-ink">Already on the board</legend>
          <p className="text-note text-muted">These outside ids were imported before, so no new card is made. Tick one to copy the changed fields onto its card.</p>
          {preview.duplicates.map((d) => (
            <label key={d.externalId} className="flex items-start gap-2 text-body text-ink">
              <input type="checkbox" className="mt-1" disabled={d.diff.length === 0} checked={update.has(d.externalId)} onChange={() => toggle(d.externalId)} />
              <span className="min-w-0 [overflow-wrap:anywhere]"><Bidi>{d.title}</Bidi> <span className="text-muted">{d.diff.length ? `changes: ${d.diff.join(', ')}` : 'no changes'}</span></span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
