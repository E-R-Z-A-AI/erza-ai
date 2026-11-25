import type { RetroItem, RetroProposal } from '../../../../../contracts/rituals.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';
import type { EstimateModel } from '../estimate/model-estimator.ts';

export interface WordingDeps { model: EstimateModel | null; prompt: string; maxUsd: number; timeoutMs: number; textChars: number; labelChars: number; maxLines: number }

const lines = (v: unknown, max: number): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]).map((x) => x.trim()).filter(Boolean).slice(0, max) : null;

// One tool-free call that sees the retro facts as data and rewords the plain proposal; any failure leaves the plain one.
export async function wordProposal(d: WordingDeps, projectId: string, items: readonly RetroItem[], plain: RetroProposal): Promise<RetroProposal> {
  if (!d.model || !items.length) return plain;
  const facts = items.map((i) => `${i.kind}: ${i.text}`).join('\n').slice(0, d.textChars);
  const prompt = withUntrustedNotice(`${d.prompt}\n\n${fenceUntrusted(facts, 'retro', d.labelChars)}\n\nCurrent wording:\n${JSON.stringify(plain)}`);
  try {
    const answer = await d.model.ask(prompt, { signal: AbortSignal.timeout(d.timeoutMs), projectId });
    if (d.maxUsd > 0 && answer.costUsd !== null && answer.costUsd > d.maxUsd) return plain;
    const v = JSON.parse(answer.text.match(/\{[\s\S]*\}/)?.[0] ?? '') as Record<string, unknown>;
    const keep = lines(v.keep, d.maxLines); const stop = lines(v.stop, d.maxLines); const tryNext = lines(v.tryNext, d.maxLines);
    return keep && stop && tryNext ? { keep, stop, tryNext } : plain;
  } catch { return plain; }
}
