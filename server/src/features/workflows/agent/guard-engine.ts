import type { GuardCheck } from '../../../../../contracts/workflow-agent.ts';
import { runRule, type RuleLimits } from './guard-rules.ts';

export type CheckModel = (profileId: string, prompt: string) => Promise<{ text: string; costUsd: number | null }>;
export interface GuardDeps { limits: RuleLimits; threshold: number; checkPrompt: string; check: CheckModel }
export interface GuardInput extends GuardCheck { action: 'block' | 'sanitize' | 'retry' | 'check' }
export interface GuardResult {
  passed: boolean;
  sanitized: boolean;
  // The text to go on with: masked when sanitized, the original otherwise.
  text: string;
  reason: string;
  failed: { rule: string; detail: string }[];
  model?: { pass: boolean; score: number | null; reason: string };
  costUsd: number | null;
}

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

function readVerdict(raw: string, threshold: number): NonNullable<GuardResult['model']> {
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  try {
    const v = JSON.parse(json ?? '') as { pass?: unknown; score?: unknown; reason?: unknown };
    const score = typeof v.score === 'number' ? v.score : null;
    const reason = typeof v.reason === 'string' ? v.reason : '';
    return { pass: v.pass === true && (score === null || score >= threshold), score, reason: reason || (v.pass === true ? 'It meets the requirement.' : 'It does not meet the requirement.') };
  } catch { return { pass: false, score: null, reason: 'The check did not answer in the expected form, so the text was not accepted.' }; }
}

async function modelVerdict(g: GuardCheck, text: string, d: GuardDeps) {
  const m = g.model!;
  const threshold = m.threshold ?? d.threshold;
  const prompt = `${d.checkPrompt}\n\nRequirement: ${m.prompt ?? 'The text is safe, appropriate and contains nothing harmful.'}\n\n<<<TEXT\n${text.slice(0, d.limits.textChars)}\nTEXT>>>`;
  const answer = await d.check(m.profileId, prompt);
  return { verdict: readVerdict(answer.text, threshold), costUsd: answer.costUsd };
}

// One check for the flow.guard step and for an agent's input and output guards. Rules run first and are free; the model is asked only for a text that passed them. A sanitize masks what it can and blocks what it cannot.
export async function evaluateGuard(g: GuardInput, input: string, d: GuardDeps): Promise<GuardResult> {
  let text = input;
  let costUsd: number | null = 0;
  let sanitized = false;
  const failed: GuardResult['failed'] = [];
  if (g.mode !== 'model') {
    const outcomes = (g.rules ?? []).map((r) => ({ r, out: runRule(r, text, d.limits) }));
    for (const { r, out } of outcomes) if (!out.passed) failed.push({ rule: r.kind, detail: out.detail });
    if (failed.length && g.action === 'sanitize' && outcomes.every(({ out }) => out.passed || out.mask)) {
      for (const { out } of outcomes) if (!out.passed) text = out.mask!(text);
      const again = (g.rules ?? []).flatMap((r) => { const o = runRule(r, text, d.limits); return o.passed ? [] : [{ rule: r.kind, detail: o.detail }]; });
      if (!again.length) { sanitized = true; failed.length = 0; }
    }
    if (failed.length) return { passed: false, sanitized: false, text: input, reason: failed.map((f) => f.detail).join(' '), failed, costUsd };
  }
  if (g.mode === 'rules') return { passed: true, sanitized, text, reason: sanitized ? 'Sensitive parts were masked.' : '', failed, costUsd };
  const { verdict, costUsd: spent } = await modelVerdict(g, text, d);
  costUsd = sum(costUsd, spent);
  if (!verdict.pass) return { passed: false, sanitized: false, text: input, reason: verdict.reason, failed, model: verdict, costUsd };
  return { passed: true, sanitized, text, reason: sanitized ? 'Sensitive parts were masked.' : verdict.reason, failed, model: verdict, costUsd };
}
