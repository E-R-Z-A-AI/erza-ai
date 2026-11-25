import { Pencil, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Bidi, Button } from '../../shared/ui.tsx';

// The key itself is never taken here: an agent reads it from the environment ERZA starts with, so this says what is missing, opens the agent's form, and checks again.
export function FixPanel({ name, problem, onCheck, onEdit }: { name: string; problem: string; onCheck: () => Promise<void>; onEdit?: () => void }) {
  const [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); try { await onCheck(); } finally { setBusy(false); } };
  return (
    <div role="group" aria-label={`Fix ${name}`} className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-box bg-fix-soft px-3 py-2.5 text-meta text-ink ms-[54px] max-sm:ms-0">
      <Bidi as="p" className="min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">{problem}</Bidi>
      {onEdit && <Button icon={Pencil} onClick={onEdit}>Edit</Button>}
      <Button icon={RefreshCw} busy={busy} onClick={() => void check()}>Check again</Button>
    </div>
  );
}
