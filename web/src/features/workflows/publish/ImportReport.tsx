import type { ExternalConversion, NodeOutcome } from '../../../../../contracts/external-import.ts';
import { TONE_TEXT, type Tone } from '../../../shared/status.ts';

const OUTCOME: Record<NodeOutcome, { label: string; tone: Tone }> = {
  converted: { label: 'Converted', tone: 'ok' },
  changed: { label: 'Converted with changes', tone: 'warn' },
  placeholder: { label: 'Needs you', tone: 'bad' },
};

// What a file from another automation tool became: what converted, what changed, and what the person must do before it can run.
export function ImportReport({ report }: { report: ExternalConversion }) {
  const c = report.counts;
  return (
    <div className="space-y-3">
      <p className="text-body text-ink">
        {c.converted} converted, {c.changed} converted with changes, {c.placeholder} marked for you to replace{c.dropped ? `, ${c.dropped} left out` : ''}.
        {report.manifest ? '' : ' What it would reach could not be listed, so it cannot be saved yet.'}
      </p>
      {report.checklist.length > 0 && (
        <section className="space-y-1">
          <h3 className="text-label font-medium text-faint">Before it can run</h3>
          <ol className="list-decimal space-y-0.5 ps-5 text-body text-ink [overflow-wrap:anywhere]">{report.checklist.map((line, i) => <li key={i}>{line}</li>)}</ol>
        </section>
      )}
      <section className="space-y-1">
        <h3 className="text-label font-medium text-faint">Steps</h3>
        <ul className="max-h-64 space-y-1 overflow-y-auto text-body">
          {report.nodes.map((n, i) => (
            <li key={i} className="[overflow-wrap:anywhere]">
              <details>
                <summary className="cursor-pointer">
                  <span className="text-ink">{n.sourceName}</span>{' '}
                  <span className={`text-note ${TONE_TEXT[OUTCOME[n.outcome].tone]}`}>{OUTCOME[n.outcome].label}{n.erzaType ? ` · ${n.erzaType}` : ''}</span>
                </summary>
                {n.notes.length > 0 ? <ul className="mt-1 list-disc space-y-0.5 ps-6 text-note text-muted">{n.notes.map((x, j) => <li key={j}>{x}</li>)}</ul> : <p className="mt-1 ps-6 text-note text-muted">Nothing to note.</p>}
              </details>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
