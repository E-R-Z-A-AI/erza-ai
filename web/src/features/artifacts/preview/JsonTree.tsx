import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { settings } from '../../../shared/settings.ts';
import { Notice } from '../../../shared/ui.tsx';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const scalar = (v: Json): ReactNode => (typeof v === 'string'
  ? <span dir="auto" className="bidi text-ink">"{v}"</span>
  : <span className="text-live">{String(v)}</span>);

// Objects and arrays fold; the first two levels start open. Past the entry limit the rest is left to Source.
export function JsonTree({ text }: { text: string }) {
  let value: Json;
  try { value = JSON.parse(text) as Json; } catch (e) {
    return <div className="p-4"><Notice tone="warn" title="Not valid JSON">{(e as Error).message}. Source shows the file as it is.</Notice></div>;
  }
  let budget = settings.artifactJsonNodes;
  const node = (key: string | null, v: Json, depth: number): ReactNode => {
    if (budget-- <= 0) return null;
    const label = key !== null && <span dir="auto" className="bidi text-muted">{key}: </span>;
    if (v === null || typeof v !== 'object') return <div key={key} className="py-0.5 ps-5">{label}{scalar(v)}</div>;
    const entries: [string, Json][] = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v);
    return (
      <details key={key} open={depth < 2} className="group/json">
        <summary className="flex cursor-pointer list-none items-center gap-1 py-0.5 select-none hover:text-ink">
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint transition-transform group-open/json:rotate-90 rtl:-scale-x-100" />
          {label}<span className="text-faint">{Array.isArray(v) ? `[${entries.length}]` : `{${entries.length}}`}</span>
        </summary>
        <div className="ms-1.5 border-s border-rule ps-2">{entries.map(([k, x]) => node(k, x, depth + 1))}</div>
      </details>
    );
  };
  const tree = node(null, value, 0);
  return (
    <div className="space-y-2 p-4">
      <div className="font-mono text-note leading-relaxed">{tree}</div>
      {budget < 0 && <p className="text-meta text-muted">The first {settings.artifactJsonNodes.toLocaleString()} entries are shown; Source has the whole file.</p>}
    </div>
  );
}
