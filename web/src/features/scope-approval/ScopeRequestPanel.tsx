import { Check, X } from 'lucide-react';
import { useState } from 'react';
import type { ScopeApproved, ScopeRequestResponse } from '../../../../contracts/scope-approval.ts';
import { api } from '../../shared/api.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bidi, Button, Notice, PathText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { DiffText } from '../isolation/index.ts';
import { PersonOnly } from '../projects/index.ts';

// An agent's request to write outside its task's contract: its reason, the exact change to contract.json, and the two answers. Renders nothing when the card has no open request.
export function ScopeRequestPanel({ projectId, cardId, onDone }: { projectId: string; cardId: string; onDone: () => void }) {
  const path = `/api/projects/${encodeURIComponent(projectId)}/board/cards/${encodeURIComponent(cardId)}/scope-request`;
  const { data, error, reload } = useResource<ScopeRequestResponse>(path);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState('');
  const r = data?.request;
  if (error) return <Notice tone="bad" title="The scope request could not be read">{error}</Notice>;
  if (!r) return null;
  const add = r.paths.filter((p) => p.ok).map((p) => p.path);

  const approve = async () => {
    setBusy(true);
    try {
      const done = await api<ScopeApproved>(`${path}/approve`, { method: 'POST', body: { paths: add } });
      toast({ title: 'Scope widened', detail: `${done.ref}: committed ${done.commit} on ${done.branch}. The card is back in To do.` });
      onDone();
    } catch (e) { toastError('Not approved', e); } finally { setBusy(false); void reload(); }
  };
  const decline = async () => {
    setBusy(true);
    try { await api(`${path}/decline`, { method: 'POST', body: { reason: why } }); toast({ title: 'Request declined', detail: `${r.ref} stays blocked.` }); onDone(); }
    catch (e) { toastError('Not declined', e); } finally { setBusy(false); void reload(); }
  };

  return (
    <section aria-label="Scope request" className="space-y-2">
      <p className="text-body"><Bidi className="font-medium">{r.ref}</Bidi> <span className="text-muted">asks to write outside its contract.</span></p>
      <blockquote className="max-h-48 overflow-auto whitespace-pre-line rounded-box border border-rule px-3 py-2 text-note text-muted [overflow-wrap:anywhere]"><Bidi>{r.reason}</Bidi></blockquote>
      <ul aria-label="Paths asked for" className="space-y-0.5 text-meta">
        {r.paths.map((p) => (
          <li key={p.path} className="flex min-w-0 flex-wrap items-baseline gap-x-2"><PathText path={p.path} /><span className={p.ok ? 'text-ok' : 'text-bad'}>{p.ok ? 'can be added' : `refused: ${p.why}`}</span></li>
        ))}
      </ul>
      {r.diff && <div className="overflow-hidden rounded-box border border-rule"><DiffText text={r.diff} /></div>}
      <p className="text-meta text-faint">Approving commits this change{r.baseBranch ? ` on ${r.baseBranch}` : ''} together with a dated line in the decisions record, after the kit's task check passes, and moves the card back to To do. Declining changes nothing in the project.</p>
      {r.blocker && <Notice tone="warn" title="Cannot be approved yet">{r.blocker}</Notice>}
      <PersonOnly>
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="primary" icon={Check} busy={busy} disabled={busy || !!r.blocker} onClick={() => void approve()}>Approve {add.length === 1 ? 'the path' : `${add.length} paths`}</Button>
          <input aria-label="Reason for declining" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason, if you decline" className="min-w-0 flex-1 rounded-box border border-rule bg-transparent px-2 py-1 text-body" />
          <Button icon={X} disabled={busy} onClick={() => void decline()}>Decline</Button>
        </div>
      </PersonOnly>
    </section>
  );
}
