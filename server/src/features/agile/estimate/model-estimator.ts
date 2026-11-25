import type { BoardCard } from '../../../../../contracts/board.ts';
import type { EstimatorPort, EstimateProposal } from '../../../../../contracts/estimate.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';

export interface EstimateModel { ask(prompt: string, o: { signal: AbortSignal; projectId: string }): Promise<{ text: string; costUsd: number | null }> }
export interface ModelEstimatorDeps { model: EstimateModel; prompt: string; maxUsd: number; timeoutMs: number; textChars: number; labelChars: number }

function read(raw: string): { usd: number; minutes: number | null; reviewRounds: number } | null {
  try {
    const v = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as Record<string, unknown>;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
    const usd = num(v.usd);
    const rounds = num(v.reviewRounds);
    return usd === null || usd <= 0 || rounds === null ? null : { usd, minutes: num(v.minutes), reviewRounds: Math.max(1, Math.round(rounds)) };
  } catch { return null; }
}

// One tool-free call that sees the card text as data. It returns a proposal or nothing; it holds no way to change a card.
export function modelEstimator(d: ModelEstimatorDeps): EstimatorPort {
  return {
    async propose(card: BoardCard): Promise<EstimateProposal | null> {
      const text = [card.title, card.description, ...card.criteria.map((c) => c.text)].join('\n').slice(0, d.textChars);
      const prompt = withUntrustedNotice(`${d.prompt}\n\n${fenceUntrusted(text, 'card', d.labelChars)}`);
      try {
        const answer = await d.model.ask(prompt, { signal: AbortSignal.timeout(d.timeoutMs), projectId: card.projectId });
        if (d.maxUsd > 0 && answer.costUsd !== null && answer.costUsd > d.maxUsd) return null;
        const v = read(answer.text);
        if (!v) return null;
        const spent = answer.costUsd === null ? 'Its cost was not reported.' : `The call cost $${answer.costUsd.toFixed(4)}.`;
        return { ...v, by: 'model', confidence: 'low', basis: `One model call from the card text, because no similar approved cards exist yet. ${spent}` };
      } catch { return null; }
    },
  };
}
