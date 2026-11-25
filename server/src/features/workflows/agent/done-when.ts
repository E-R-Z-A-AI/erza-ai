import type { DoneWhenVerdict, RuntimeBindings, StepRequest } from '../engine/port.ts';
import { modelChecker } from './agent-guards.ts';

export interface DoneWhenDeps {
  model: RuntimeBindings['model'];
  gate: RuntimeBindings['gate'];
  profileId: string;
  prompt: string;
  maxUsd: number;
  timeoutMs: number;
  outputChars: number;
}

// unchecked (no profile, error, timeout, over cap, unreadable answer) never counts as met.
const MARK = /<<<OUTPUT|OUTPUT>>>/g;

function read(raw: string): { met: boolean; reason: string } | null {
  try {
    const v = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as { met?: unknown; reason?: unknown };
    return typeof v.met === 'boolean' ? { met: v.met, reason: typeof v.reason === 'string' ? v.reason.trim() : '' } : null;
  } catch { return null; }
}

// One tool-free model call that sees only the line and the step's output, the output framed as data.
export async function checkDoneWhen(a: { doneWhen: string; output: string; req: StepRequest; deps: DoneWhenDeps }): Promise<DoneWhenVerdict> {
  const { doneWhen, output, req, deps } = a;
  const unchecked = (reason: string, costUsd: number | null = null): DoneWhenVerdict => ({ result: 'unchecked', reason, costUsd });
  if (!deps.profileId) return unchecked('no agent profile is set for these checks (ACC_WORKFLOW_DONE_WHEN_PROFILE) and the step names none.');
  const prompt = `${deps.prompt}\n\nRequirement: ${doneWhen}\n\n<<<OUTPUT\n${output.replace(MARK, '').slice(0, deps.outputChars)}\nOUTPUT>>>`;
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(deps.timeoutMs)]);
    const answer = await modelChecker(deps, { ...req, signal })(deps.profileId, prompt);
    if (deps.maxUsd > 0 && answer.costUsd !== null && answer.costUsd > deps.maxUsd) return unchecked(`the check cost more than its limit of $${deps.maxUsd}.`, answer.costUsd);
    const verdict = read(answer.text);
    if (!verdict) return unchecked('the checker did not answer in the expected form.', answer.costUsd);
    return { result: verdict.met ? 'met' : 'unmet', reason: verdict.reason || (verdict.met ? 'It meets the line.' : 'It does not meet the line.'), costUsd: answer.costUsd };
  } catch (e) {
    return unchecked(req.signal.aborted ? 'the step was cancelled.' : `the checker could not run: ${e instanceof Error ? e.message : String(e)}`);
  }
}
