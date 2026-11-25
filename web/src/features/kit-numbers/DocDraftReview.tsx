import { Check, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { KitDocDraft } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Bidi, Button, Notice, PathText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { DiffText } from '../isolation/index.ts';
import { LadderLine } from './LadderLine.tsx';
import { lineDiff } from './lineDiff.ts';

// The drafted change to one doc, read before anything is written; Apply writes it only if the doc is unchanged since.
export function DocDraftReview({ id, onDone }: { id: string; onDone: () => void }) {
  const { data, error } = useResource<{ drafts: KitDocDraft[] }>('/api/kit-drafts');
  const draft = data?.drafts.find((d) => d.id === id) ?? null;
  const diff = useMemo(() => (draft ? lineDiff(draft.before, draft.after) : ''), [draft]);
  const [busy, setBusy] = useState(false);
  const decide = async (how: 'apply' | 'reject') => {
    setBusy(true);
    try {
      const { draft: done } = await api<{ draft: KitDocDraft }>(`/api/kit-drafts/${encodeURIComponent(id)}/${how}`, { method: 'POST' });
      toast(done.state === 'applied' ? { title: 'Doc updated', detail: `${done.doc}, approved by ${done.decidedBy}` }
        : done.state === 'stale' ? { title: 'Nothing written', detail: done.problem ?? 'The doc changed since the draft.' }
          : { title: 'Draft rejected', detail: done.doc });
      onDone();
    } catch (e) { toast({ title: 'That did not work', detail: (e as Error).message }); } finally { setBusy(false); }
  };

  if (error) return <Notice tone="bad" title="This draft could not be opened">{error}</Notice>;
  if (!data) return <p role="status" className="text-body text-muted">Opening the draft…</p>;
  if (!draft) return <Notice tone="warn" title="This draft is gone">It was decided elsewhere or removed with its project.</Notice>;
  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-baseline gap-2 text-body"><span className="text-muted">Change to</span><PathText path={draft.doc} /></div>
      <ul className="list-disc space-y-0.5 ps-4 text-meta text-muted">{draft.findings.map((f) => <li key={f}><Bidi>{f}</Bidi></li>)}</ul>
      <div className="overflow-hidden rounded-box border border-rule"><DiffText text={diff || '(no line changes)'} /></div>
      <p className="text-meta text-faint">Drafted by the {draft.rung === 'api' ? 'paid' : draft.rung === 'cli' ? 'agent' : 'local'} model from the findings and the recent commits. Nothing is written until you apply it, and only if the doc has not changed since.</p>
      <LadderLine />
      {draft.state === 'waiting' && (
        <div className="flex flex-wrap gap-2">
          <Button tone="primary" icon={Check} busy={busy} onClick={() => void decide('apply')}>Apply to {draft.doc}</Button>
          <Button icon={X} disabled={busy} onClick={() => void decide('reject')}>Reject</Button>
        </div>
      )}
    </div>
  );
}
