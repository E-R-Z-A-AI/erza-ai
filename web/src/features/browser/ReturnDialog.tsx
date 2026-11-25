import { useState } from 'react';
import { Bidi, Button, Dialog } from '../../shared/ui.tsx';

// Per site: ask each time (the default) or let the agent act there for the rest of this browser session.
export function ReturnDialog({ domains, earlier, busy, onReturn, onCancel }: { domains: string[]; earlier: string[]; busy: boolean; onReturn: (allow: string[]) => void; onCancel: () => void }) {
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const set = (d: string, on: boolean) => setAllowed((s) => { const n = new Set(s); if (on) n.add(d); else n.delete(d); return n; });
  const site = (d: string) => (
    <fieldset key={d} className="space-y-1 rounded-box border border-rule px-3 py-2">
      <legend className="px-1 font-semibold text-ink"><Bidi>{d}</Bidi></legend>
      <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name={`allow-${d}`} checked={!allowed.has(d)} onChange={() => set(d, false)} />Ask each time</label>
      <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name={`allow-${d}`} checked={allowed.has(d)} onChange={() => set(d, true)} />Allow for this browser session</label>
    </fieldset>
  );
  const before = domains.filter((d) => earlier.includes(d));
  return (
    <Dialog open title="Give the browser back" onClose={onCancel}
      actions={<>
        <Button onClick={onCancel} className="min-h-[44px]">Keep it</Button>
        <Button tone="primary" busy={busy} onClick={() => onReturn([...allowed])} className="min-h-[44px]">Give back</Button>
      </>}>
      <p>Where you signed in, the agent asks you before it clicks, types or sends anything. Following links and reading never ask.</p>
      {domains.filter((d) => !earlier.includes(d)).map(site)}
      {before.length > 0 && (
        <details className="space-y-2">
          <summary className="min-h-[44px] cursor-pointer py-2 text-muted">Signed in before you took over ({before.length})</summary>
          {before.map(site)}
        </details>
      )}
    </Dialog>
  );
}
