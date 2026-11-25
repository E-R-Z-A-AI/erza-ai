import { plural } from '../../../shared/format.ts';
import { settings } from '../../../shared/settings.ts';
import { parseDelimited } from './csv.ts';

export function TablePreview({ text, tab }: { text: string; tab: boolean }) {
  const { rows, more } = parseDelimited(text, tab ? '\t' : ',', settings.artifactTableRows + 1);
  const [head = [], ...body] = rows;
  if (!head.length) return <p className="p-4 text-body text-muted">This file is empty.</p>;
  return (
    <div className="space-y-2 p-3">
      <div tabIndex={0} role="region" aria-label="Table" className="max-h-[70vh] overflow-auto rounded-box border border-rule focus-visible:outline-2 focus-visible:outline-live">
        <table className="w-full border-collapse text-start text-body">
          <thead className="sticky top-0 bg-sunk">
            <tr>
              <th scope="col" className="w-10 border-b border-rule px-2 py-1.5 text-end text-label font-normal text-faint"><span className="sr-only">Row</span></th>
              {head.map((h, i) => <th key={i} scope="col" dir="auto" className="bidi border-b border-rule px-3 py-1.5 text-start text-caption font-semibold whitespace-nowrap text-muted">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {body.map((r, n) => (
              <tr key={n} className="border-b border-rule last:border-0 hover:bg-raised">
                <td className="px-2 py-1.5 text-end text-label text-faint tabular-nums">{n + 1}</td>
                {head.map((_, k) => <td key={k} dir="auto" className="bidi px-3 py-1.5 align-top tabular-nums">{r[k] ?? ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-meta text-muted">{plural(body.length, 'row')}{more ? `, the first ${settings.artifactTableRows.toLocaleString()} shown; the rest are in Source` : ''}.</p>
    </div>
  );
}
