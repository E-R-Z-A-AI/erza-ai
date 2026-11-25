import { Check, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ImprovementResponse } from '../../../../contracts/improvement.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Button, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { lineDiff, type DiffLine } from './lineDiff.ts';

function Side({ title, lines, mark, tone }: { title: string; lines: DiffLine[]; mark: string; tone: string }) {
  return (
    <section aria-label={title} className="min-w-0 overflow-hidden rounded-box border border-rule-strong bg-paper">
      <h3 className="border-b border-rule px-3 py-1.5 text-label font-semibold text-muted">{title}</h3>
      <ol className="text-body">
        {lines.map((l, i) => (
          <li key={i} data-changed={l.changed || undefined} className={cx('flex gap-2 px-3 py-px', l.changed && tone)}>
            <span aria-hidden className="w-3 shrink-0 select-none text-faint">{l.changed ? mark : ''}</span>
            {l.changed && <span className="sr-only">{mark === '+' ? 'Added: ' : 'Removed: '}</span>}
            <span dir="auto" className="bidi min-w-0 whitespace-pre-wrap break-words">{l.text || ' '}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ProposalReview({ id, onDone }: { id: string; onDone: () => void }) {
  const { data, error } = useResource<ImprovementResponse>('/api/improvement');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const proposal = data?.proposals.find((p) => p.id === id) ?? null;
  const diff = useMemo(() => (proposal ? lineDiff(proposal.before, proposal.after) : null), [proposal]);

  const decide = async (verb: 'approve' | 'reject') => {
    setBusy(verb); setRefused(null);
    try {
      await api(`/api/improvement/${encodeURIComponent(id)}/${verb}`, { method: 'POST' });
      toast({ title: verb === 'approve' ? 'Applied' : 'Rejected', detail: proposal?.reason ?? '' });
      onDone();
    } catch (e) { setRefused((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <li aria-label="Proposed change" className="space-y-3 bg-raised px-3 pb-3">
      {error ? <Notice tone="bad" title="This proposal could not be opened">{error}</Notice>
        : !proposal || !diff ? <p role="status" className="text-body text-muted">Opening the proposal…</p>
          : (
            <>
              <p dir="auto" className="bidi text-body text-ink">{proposal.reason}</p>
              <p className="text-meta text-muted">Changed lines are marked with − and + as well as colour. Nothing changes until you approve.</p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Side title="Before" lines={diff.before} mark="−" tone="bg-bad-soft" />
                <Side title="After" lines={diff.after} mark="+" tone="bg-ok-soft" />
              </div>
              {refused && <div role="alert"><Notice tone="warn" title="Nothing was applied">{refused}</Notice></div>}
              <div className="flex flex-wrap gap-2">
                {proposal.after === proposal.before
                  ? <span className="self-center text-meta text-muted">Nothing to apply</span>
                  : data?.approveHere
                  ? <Button tone="safe" icon={Check} busy={busy === 'approve'} disabled={busy !== null} onClick={() => void decide('approve')}>Approve</Button>
                  : <span className="self-center text-meta text-muted">Approve on your computer</span>}
                <Button tone="quiet" icon={X} busy={busy === 'reject'} disabled={busy !== null} onClick={() => void decide('reject')}>Reject</Button>
              </div>
            </>
          )}
    </li>
  );
}
