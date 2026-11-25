import { FileInput, ScanSearch, X } from 'lucide-react';
import { useState } from 'react';
import { Button, TEXTAREA } from '../../shared/ui.tsx';
import type { Desk } from './parts.tsx';
import { prdDraft, SPEC_REVIEW } from './prd.ts';

// A whole PRD into numbered specs, in a separate copy so its files are reviewed before they reach the project.
export function FromPrd({ desk, specs }: { desk: Desk; specs: number }) {
  const [open, setOpen] = useState(false);
  const [prd, setPrd] = useState('');
  if (!open) return (
    <div className="flex flex-wrap gap-2">
      <Button icon={FileInput} onClick={() => setOpen(true)}>Turn a PRD into specs</Button>
      {specs > 0 && <Button icon={ScanSearch} onClick={() => desk.toSession(SPEC_REVIEW)} title="Prefills a new chat; another agent reads the specs and changes nothing">Review the specs with another agent</Button>}
    </div>
  );
  return (
    <div className="w-full space-y-3 rounded-box border border-rule-strong p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-item font-semibold text-ink">Turn a PRD into specs</h3>
        <Button tone="quiet" icon={X} aria-label="Close" onClick={() => setOpen(false)} className="px-2" />
      </div>
      <label className="block space-y-1">
        <span className="text-note text-muted">Paste the PRD, or the full path of its file when it is long (a .md, .docx or .pdf).</span>
        <textarea value={prd} onChange={(e) => setPrd(e.target.value)} rows={8} dir="auto" className={TEXTAREA} placeholder="C:\docs\product-requirements.md, or the PRD itself" />
      </label>
      <p className="text-note text-muted">The agent saves the PRD word for word beside the specs, writes one numbered spec per capability with every line pointing to its source in the PRD, turns whatever the PRD leaves open into a question instead of a guess, checks its own work against the PRD, and ends with a coverage table. It works in a separate copy: <span className="font-medium text-ink">Review changes</span> shows every file before you merge or discard it. Then a second agent checks them line by line against the same PRD.</p>
      <Button tone="primary" icon={FileInput} disabled={!prd.trim()} onClick={() => desk.toSession(prdDraft(prd), true)}>Prepare the request</Button>
    </div>
  );
}
