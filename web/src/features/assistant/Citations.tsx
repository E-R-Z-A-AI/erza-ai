import { FileText } from 'lucide-react';
import type { Citation } from '../../../../contracts/workflow-chat.ts';
import { Bidi } from '../../shared/ui.tsx';

export function Citations({ citations }: { citations: Citation[] }) {
  return (
    <ul aria-label="Where the workflow found this" className="space-y-1.5 text-meta">
      {citations.map((c, i) => (
        <li key={i} data-citation className="rounded-box border border-rule px-2 py-1 text-muted">
          <span className="flex items-center gap-1 text-ink"><FileText aria-hidden className="size-3.5 shrink-0" /><Bidi path className="truncate font-mono">{c.path}</Bidi>{c.project ? <span className="text-faint"> · <Bidi>{c.project}</Bidi></span> : null}</span>
          <Bidi as="p" className="mt-0.5">{c.snippet}</Bidi>
        </li>
      ))}
    </ul>
  );
}
