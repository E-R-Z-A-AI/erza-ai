import { ChevronRight, Trash2 } from 'lucide-react';
import type { MemoryEntry, MemoryResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, When } from '../../shared/ui.tsx';
import { STATUS_LABEL, sourceLabel, type Act } from './model.ts';

export function History({ entries, busy, act }: { entries: MemoryEntry[]; busy: string | null; act: Act }) {
  if (!entries.length) return null;
  return (
    <details className="group space-y-2">
      <summary className="flex cursor-pointer items-center gap-1 text-heading font-semibold select-none">
        <ChevronRight aria-hidden className="size-4 transition-transform group-open:rotate-90" />History<span className="ms-1 text-body font-normal text-faint">{entries.length}</span>
      </summary>
      <p className="text-meta text-muted">Replaced or held memories, kept as they were. Chats are told none of them.</p>
      <ol className="overflow-hidden surface rounded-panel">
        {entries.map((e) => (
          <li key={e.id} className="flex items-start gap-3 border-b border-rule px-4 py-3 last:border-b-0">
            <div className="min-w-0 flex-1 space-y-1">
              <Bidi as="p" line className="text-item break-words whitespace-pre-wrap text-muted">{e.text}</Bidi>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-faint">
                <span>{STATUS_LABEL[e.status]}</span>
                <span>True <When at={e.validFrom} />{e.validUntil && <> until <When at={e.validUntil} /></>}</span>
                <span>{sourceLabel(e)}</span>
                {e.quarantine && <span className="text-warn">{e.quarantine}</span>}
              </div>
            </div>
            <Button tone="quiet" icon={Trash2} busy={busy === e.id} aria-label="Delete this old memory"
              onClick={() => void act(e.id, () => api<MemoryResponse>(`/api/memory/entries/${e.id}`, { method: 'DELETE' }))} />
          </li>
        ))}
      </ol>
    </details>
  );
}
