import { useState } from 'react';
import type { ResultEvent } from '../../../../contracts/api.ts';
import { duration } from '../../shared/format.ts';

type Result = ResultEvent;

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;

function took(ms: number): string {
  if (ms < MINUTE_MS) return `${Math.max(1, Math.round(ms / SECOND_MS))} s`;
  return `${Math.round(ms / MINUTE_MS)} min`;
}

const money = (usd: number) => (usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`);
const n = (v: number) => v.toLocaleString();

export function TurnSummary({ e }: { e: Result }) {
  const [open, setOpen] = useState(false);
  const plain = [e.durationMs != null && `in ${took(e.durationMs)}`, e.costUsd != null && money(e.costUsd)].filter(Boolean).join(' · ');
  const input = e.usage?.input_tokens ?? 0;
  const cached = e.usage?.cached_input_tokens ?? 0;
  const output = e.usage?.output_tokens ?? 0;
  const fresh = Math.max(0, input - cached);
  const detail = [
    e.turns != null && `${e.turns} model turns`,
    e.durationMs != null && `took ${duration(e.durationMs)}`,
    e.costUsd != null && `est. $${e.costUsd.toFixed(4)}`,
    e.usage && `${n(fresh + output)} tokens (${n(fresh)} new in, ${n(output)} out)`,
    e.usage && cached > 0 && `${n(cached)} re-read at a lower price (cache)`,
  ].filter(Boolean).join(' · ');
  return (
    <>
      {plain && <span>{plain}</span>}
      {detail && (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="rounded-cell px-1 text-meta underline decoration-dotted hover:text-ink">usage</button>
          {open && <span className="w-full text-faint">{detail}</span>}
        </>
      )}
    </>
  );
}
