import { useEffect, useState } from 'react';
import type { ApprovalCard as Card } from '../../../../contracts/inbox.ts';
import { api } from '../../shared/api.ts';
import { ApprovalCard } from './ApprovalCard.tsx';

// The approvals one run waits for, read again whenever the run moves (tick). A card stays after it is answered, to say what happened.
export function RunApprovals({ runId, tick }: { runId: string; tick: unknown }) {
  const [cards, setCards] = useState<Card[]>([]);
  useEffect(() => { setCards([]); }, [runId]);
  useEffect(() => {
    let stop = false;
    api<{ approvals: Card[] }>(`/api/workflow-runs/${encodeURIComponent(runId)}/approvals`).then((r) => {
      if (!stop) setCards((was) => [...was, ...r.approvals.filter((a) => !was.some((w) => w.interruptId === a.interruptId))]);
    }, () => {});
    return () => { stop = true; };
  }, [runId, tick]);
  if (!cards.length) return null;
  return <div className="flex flex-col gap-3">{cards.map((a) => <ApprovalCard key={a.interruptId} card={a} />)}</div>;
}
