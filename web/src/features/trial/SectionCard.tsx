import { CircleDashed } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TrialMeasure, TrialSection } from '../../../../contracts/api.ts';
import { figureText, judged } from './figures.ts';

function Figure({ m, which }: { m: TrialMeasure; which: 'now' | 'previous' }) {
  const f = which === 'now' ? m.now : m.previous;
  if (!f) return <span className="whitespace-nowrap text-faint">too few to compare</span>;
  const { main, behind } = figureText(m.unit, f);
  return (
    <span className="inline-flex flex-wrap items-baseline justify-end gap-x-1.5">
      <span className="font-semibold whitespace-nowrap text-ink tabular-nums">{main}</span>
      {behind && <span className="text-meta text-muted tabular-nums">{behind}</span>}
      {which === 'now' && judged(m.unit) && f.value !== null && !f.enough && <span className="text-meta text-warn">too few to judge</span>}
    </span>
  );
}

// One feature: its measures as a table (rows stack on a phone) and what it cannot measure, with the reason.
// badge sits beside the title; children go between the table and what is not measured.
export function SectionCard({ s, badge, children }: { s: TrialSection; badge?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-labelledby={`trial-${s.id}`} className="min-w-0 surface rounded-panel shadow-card">
      <header className="border-b border-rule px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={`trial-${s.id}`} className="text-heading font-semibold text-ink">{s.title}</h2>
          {badge}
        </div>
        <p className="mt-0.5 text-meta text-muted">{s.question}</p>
      </header>
      {s.measures.length > 0 && (
        <table className="w-full border-collapse text-body">
          <caption className="sr-only">{s.title}: this period and the one before</caption>
          <thead className="max-sm:sr-only">
            <tr className="text-label text-faint">
              <th scope="col" className="px-4 pt-2 pb-1 text-start font-normal">Measure</th>
              <th scope="col" className="px-4 pt-2 pb-1 text-end font-normal">This period</th>
              <th scope="col" className="px-4 pt-2 pb-1 text-end font-normal">The period before</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {s.measures.map((m) => (
              <tr key={m.id} className="max-sm:grid max-sm:grid-cols-1 max-sm:gap-0.5 max-sm:px-4 max-sm:py-2.5">
                <th scope="row" className="px-4 py-2 text-start align-top font-normal max-sm:p-0">
                  <span className="text-ink">{m.label}</span>
                  {m.note && <span className="mt-0.5 block text-meta text-faint">{m.note}</span>}
                </th>
                <td className="px-4 py-2 text-end align-top max-sm:p-0 max-sm:text-start">
                  <span className="text-meta text-faint sm:hidden">This period: </span><Figure m={m} which="now" />
                </td>
                <td className="px-4 py-2 text-end align-top text-meta max-sm:p-0 max-sm:text-start">
                  <span className="text-faint sm:hidden">Before: </span><Figure m={m} which="previous" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {children}
      {s.gaps.length > 0 && (
        <div className="border-t border-rule px-4 py-3">
          <h3 className="text-label font-semibold text-faint">Not measured yet</h3>
          <ul className="mt-1.5 space-y-1.5">
            {s.gaps.map((g) => (
              <li key={g.label} className="flex gap-2 text-meta">
                <CircleDashed aria-hidden className="mt-0.5 size-3.5 shrink-0 text-neutral" strokeWidth={2.25} />
                <span><span className="text-ink">{g.label}.</span> <span className="text-muted">{g.reason}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
