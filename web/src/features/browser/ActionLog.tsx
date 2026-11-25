import { useState } from 'react';
import type { BrowserActionRow } from '../../../../contracts/browser.ts';
import { toastError } from '../../shared/toast.tsx';
import { Button, Details, When } from '../../shared/ui.tsx';
import { browserApi } from './api.ts';

// What the agent, the person and ERZA did in this browser, read a page at a time when opened.
export function ActionLog({ id }: { id: string }) {
  const [rows, setRows] = useState<BrowserActionRow[] | null>(null);
  const [next, setNext] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  const more = async () => {
    if (next === null) return;
    setBusy(true);
    try {
      const page = await browserApi.actions(id, next);
      setRows((r) => [...(r ?? []), ...page.rows]);
      setNext(page.next);
    } catch (e) { toastError('Could not read what happened in this browser', e); } finally { setBusy(false); }
  };
  return (
    <Details label="What happened in this browser" onToggle={(open) => { if (open && rows === null) void more(); }}>
      {rows?.length === 0 && <p className="text-note text-muted">Nothing yet.</p>}
      {!!rows?.length && (
        <ol className="space-y-1 text-note">
          {rows.map((r) => (
            <li key={r.seq} className="flex flex-wrap gap-x-2">
              <When at={r.at} className="text-faint" />
              <span className="font-medium">{r.actor === 'agent' ? 'Agent' : r.actor === 'person' ? 'You' : 'ERZA'}</span>
              <span>{r.kind}</span>
              {r.host && <span dir="ltr" className="text-muted">{r.host}</span>}
              <span className={r.class === 'refused' ? 'text-bad' : r.class === 'sensitive' ? 'text-warn' : 'text-muted'}>{r.outcome}</span>
            </li>
          ))}
        </ol>
      )}
      {next !== null && rows !== null && <Button busy={busy} onClick={() => void more()} className="mt-2 min-h-[44px]">Show more</Button>}
    </Details>
  );
}
