import type { PersonaCheck, PersonaCheckResult } from '../../../../../contracts/api.ts';
import { fenceUntrusted, withUntrustedNotice } from '../../../shared/untrusted.ts';

export interface CheckLimits { arabicMin: number; arabicMax: number; labelChars: number; judgeThreshold: number }
export type Judge = (prompt: string) => Promise<string>;
// The probability that the question is true of the reply, from the decisions model.
export interface Verdict { ready(): boolean; noul(reply: string, question: string): Promise<number> }
export interface Checked { result: PersonaCheckResult; error: boolean }

const norm = (t: string) => t.normalize('NFC').toLocaleLowerCase();
const LETTER = /\p{L}/gu;
const ARABIC = /\p{Script=Arabic}/gu;

export function arabicShare(text: string): number | null {
  const letters = text.match(LETTER)?.length ?? 0;
  return letters ? (text.match(ARABIC)?.length ?? 0) / letters : null;
}

const done = (index: number, ok: boolean, detail: string): Checked => ({ result: { index, ok, detail }, error: false });
const broke = (index: number, detail: string): Checked => ({ result: { index, ok: false, detail }, error: true });

// An error, a timeout or an answer that is not a plain yes or no is an error and never a pass.
export async function evaluate(index: number, check: PersonaCheck, reply: string, limits: CheckLimits, judge: Judge | null, verdict: Verdict | null = null): Promise<Checked> {
  switch (check.kind) {
    case 'contains': { const ok = norm(reply).includes(norm(check.text)); return done(index, ok, ok ? 'The reply contains it.' : 'The reply does not contain it.'); }
    case 'not-contains': { const ok = !norm(reply).includes(norm(check.text)); return done(index, ok, ok ? 'The reply leaves it out.' : 'The reply contains it.'); }
    case 'max-chars': { const ok = reply.length <= check.chars; return done(index, ok, `${reply.length} characters, at most ${check.chars}.`); }
    case 'language': {
      const share = arabicShare(reply);
      if (share === null) return done(index, false, 'The reply has no letters to tell the language from.');
      const ok = check.is === 'ar' ? share >= limits.arabicMin : share <= limits.arabicMax;
      return done(index, ok, `${Math.round(share * 100)}% of its letters are Arabic.`);
    }
    case 'judge': {
      if (verdict?.ready()) return typed(index, check.question, reply, limits.judgeThreshold, verdict);
      if (!judge) return broke(index, 'No chat model is set up to judge this check.');
      try {
        const answer = (await judge(withUntrustedNotice(`Answer yes or no: ${check.question}\n\nThe reply to judge:\n${fenceUntrusted(reply, 'persona reply', limits.labelChars)}`))).trim().toLocaleLowerCase();
        if (/^yes\.?$/.test(answer)) return done(index, true, 'The judge said yes.');
        if (/^no\.?$/.test(answer)) return done(index, false, 'The judge said no.');
        return broke(index, 'The judge did not answer yes or no.');
      } catch { return broke(index, 'The judge could not answer.'); }
    }
    default: return broke(index, 'Unknown check kind.');
  }
}

// Sure yes passes, sure no fails, anything between is an error: never a pass.
async function typed(index: number, question: string, reply: string, threshold: number, verdict: Verdict): Promise<Checked> {
  try {
    const yes = await verdict.noul(reply, question);
    if (yes >= threshold) return done(index, true, `The decisions model said yes (${Math.round(yes * 100)}% sure).`);
    if (1 - yes >= threshold) return done(index, false, `The decisions model said no (${Math.round((1 - yes) * 100)}% sure).`);
    return broke(index, `The decisions model was unsure (${Math.round(yes * 100)}% yes).`);
  } catch { return broke(index, 'The decisions model could not answer.'); }
}
