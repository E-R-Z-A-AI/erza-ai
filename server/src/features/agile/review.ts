import type { BoardReview, EvidenceResponse, EvidenceVerdict } from '../../../../contracts/api.ts';

const RANK: Record<EvidenceVerdict, number> = { pass: 0, warn: 1, block: 2 };

export function reviewOf(cardId: string, sessionId: string, e: EvidenceResponse, builtAt: string): BoardReview {
  const verdict = e.checks.reduce<EvidenceVerdict>((worst, c) => (RANK[c.verdict] > RANK[worst] ? c.verdict : worst), 'pass');
  return {
    cardId, sessionId, builtAt, verdict, afterChange: e.afterChange,
    flags: [...(e.files.every((f) => f.state === 'unchanged') ? ['no-change' as const] : []), ...(e.afterChange?.ran === 'no' ? ['no-check-after-change' as const] : [])],
  };
}
