import type { ReactNode } from 'react';

export interface TableColumn { label: string; numeric?: boolean }

// The text alternative of a chart: every value it draws, in a table a screen reader walks cell by cell.
export function DataTable({ caption, columns, rows }: { caption: string; columns: TableColumn[]; rows: ReactNode[][] }) {
  return (
    <div className="max-h-80 overflow-auto rounded-box border border-rule">
      <table className="w-full border-collapse text-meta">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-paper">
          <tr>{columns.map((c) => <th key={c.label} scope="col" className={c.numeric ? 'px-3 py-1.5 text-end font-semibold text-muted' : 'px-3 py-1.5 text-start font-semibold text-muted'}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => j === 0
                ? <th key={j} scope="row" className="px-3 py-1 text-start font-normal whitespace-nowrap text-ink">{cell}</th>
                : <td key={j} className={columns[j]?.numeric ? 'px-3 py-1 text-end text-ink tabular-nums' : 'px-3 py-1 text-ink'}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A table for bars: one row per bucket, one column per series, with what a gap or a missing record means.
export function bucketTable(buckets: { long: string; before: boolean }[], series: { label: string; values: (number | null)[] }[], format: (n: number) => string, gaps?: (string | null)[]): { columns: TableColumn[]; rows: ReactNode[][] } {
  const columns = [{ label: 'Period' }, ...series.map((s) => ({ label: s.label, numeric: true })), ...(series.length > 1 ? [{ label: 'Total', numeric: true }] : [])];
  const rows = buckets.map((b, i) => {
    if (b.before) return [b.long, ...columns.slice(1).map(() => 'no record')];
    const total = series.reduce((n, s) => n + (s.values[i] ?? 0), 0);
    const cells = series.map((s) => (s.values[i] === null ? 'not reported' : format(s.values[i] ?? 0)));
    return [b.long, ...cells, ...(series.length > 1 ? [total === 0 && gaps?.[i] ? 'not reported' : format(total)] : [])];
  });
  return { columns, rows };
}
