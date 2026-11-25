import { NO_MACHINE_CHECK, type DoneGateInput, type GateReason, type GateState } from '../../../../contracts/agile.ts';
import type { BoardReview, Criterion } from '../../../../contracts/board.ts';

const reason = (source: GateReason['source'], code: string, text: string, overridable = true): GateReason => ({ source, code, text, overridable });

const bare = (t: string) => t.replace(/[.\s]+$/, '');

const proved = (c: Criterion, review: BoardReview | null): boolean => {
  const after = review?.afterChange;
  return !!c.command && after?.ran === 'yes' && after.passed === true && (after.command ?? '').includes(c.command);
};

// Machines gate the Approve button; nothing here marks a card done.
export function doneGate(i: DoneGateInput): { state: GateState; reasons: GateReason[]; notice: typeof NO_MACHINE_CHECK | null } {
  const reasons: GateReason[] = i.guardStops.map((text) => reason('guard', 'guard-stop', text, false));
  const waived = new Set(i.waivers.map((w) => w.criterionId));
  for (const c of i.criteria) {
    if (waived.has(c.id)) continue;
    if (c.state === 'unmet') reasons.push(reason('criteria', 'unmet', `Not met: ${c.text}`, false));
    else if (c.state === 'open') reasons.push(reason('criteria', 'open', `Not yet marked met: ${c.text}`));
    else if (c.command && !proved(c, i.review)) reasons.push(reason('criteria', 'command-unproved', `No passing run of "${c.command}" after the last change: ${c.text}`));
  }
  if (i.review?.verdict === 'block') reasons.push(reason('evidence', 'failed', 'The evidence check found a problem with this work.'));
  if (i.review?.flags.includes('no-change') && !i.card.nonCode) reasons.push(reason('evidence', 'no-change', 'The session changed no files. Mark the card as not code if that is expected.'));

  const machine = i.card.hasDoneWhen || i.criteria.some((c) => c.command);
  if (i.card.hasDoneWhen) {
    const result = i.checker?.result ?? 'unchecked';
    if (result !== 'met') reasons.push(reason('checker', result, result === 'unmet' ? `The check says it is not done: ${i.checker?.reason ?? ''}`.trim() : `The check could not confirm it${i.checker ? `: ${bare(i.checker.reason)}` : ' (it has not run)'}.`));
  } else if (!machine && i.config.requireChecker) reasons.push(reason('checker', 'missing', 'This card has no machine check, and this setup requires one.'));

  const state: GateState = reasons.some((r) => !r.overridable) ? 'blocked' : reasons.length ? 'needs-attention' : 'ready';
  return { state, reasons, notice: machine ? null : NO_MACHINE_CHECK };
}
