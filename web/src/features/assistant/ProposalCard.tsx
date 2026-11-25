import { Check, MessageCircleQuestion, X } from 'lucide-react';
import type { AssistantRouteResponse } from '../../../../contracts/api.ts';
import { Bidi, Button } from '../../shared/ui.tsx';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const SKIPPED = { failed: 'it did not answer', 'low-confidence': 'it was not sure', 'no-target': 'it found no target' } as const;
const decidedNote = (d: AssistantRouteResponse['decision']) => !d.decidedBy ? null : d.decidedBy === 'decisions' ? 'decided by the Decisions model'
  : d.typedSkipped ? `decided by the Chat model, because the Decisions model's answer was not used: ${SKIPPED[d.typedSkipped]}` : 'decided by the Chat model';

// The assistant only proposes; nothing starts or opens until Confirm.
export function ProposalCard({ result, busy, voiceHint, onDecide }: {
  result: AssistantRouteResponse; busy: 'ask' | 'confirm' | 'reject' | null; voiceHint: string | null; onDecide: (choice: 'confirm' | 'reject') => void;
}) {
  const proposal = result.proposal;
  if (!proposal) return null;
  return (
    <div role="group" aria-label="Proposal" className="space-y-2 rounded-[16px] bg-bubble p-3.5 ring-1 ring-accent/50">
      <p className="m-0 flex items-start gap-2 text-body font-medium text-ink"><MessageCircleQuestion aria-hidden className="mt-0.5 size-4 shrink-0 text-live" /><Bidi>{proposal.label}</Bidi></p>
      <p className="m-0 text-meta text-faint">{result.decision.reason} · {decidedNote(result.decision) && `${decidedNote(result.decision)} · `}{Math.round(result.decision.confidence * 100)}% sure · expires at {clock(proposal.expiresAt)}</p>
      {proposal.startsAt && <p className="m-0 text-meta text-muted">Starts by itself at {clock(proposal.startsAt)} unless you answer, in the agent's default mode, so risky steps still ask you.</p>}
      {proposal.risk.length > 0 && <p className="m-0 text-meta text-warn">Waits for you: it mentions {proposal.risk.map((r) => `${r.flag} ("${r.word}")`).join(', ')}.</p>}
      {voiceHint && <p className="m-0 text-meta text-muted">{voiceHint}</p>}
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" icon={Check} busy={busy === 'confirm'} disabled={busy !== null} onClick={() => onDecide('confirm')}>Confirm</Button>
        <Button tone="quiet" icon={X} busy={busy === 'reject'} disabled={busy !== null} onClick={() => onDecide('reject')}>Reject</Button>
      </div>
    </div>
  );
}
