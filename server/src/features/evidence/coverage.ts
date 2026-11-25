import type { EvidenceCheck } from '../../../../contracts/api.ts';
import type { Citations } from './citations.ts';
import type { NumberTally } from './numbers.ts';

export interface CoverageInput { citations: Citations; numbers: NumberTally; dataOutputs: number; approvalPending: boolean }

// Says plainly what was verified and what was not; automatic checks cover a minority of claims.
export function coverageCheck(i: CoverageInput): EvidenceCheck | null {
  const checkedNumbers = i.numbers.found + i.numbers.missing.length;
  const done = [
    i.citations.local ? `${i.citations.local} file citations looked up` : '',
    checkedNumbers ? `${checkedNumbers} figures matched against their cited file` : '',
  ].filter(Boolean);
  const not = [
    i.citations.web ? `${i.citations.web} web links not opened` : '',
    i.numbers.unread ? `${i.numbers.unread} figures whose source was not read` : '',
    i.dataOutputs ? `${i.dataOutputs} data files not re-run` : '',
    i.approvalPending ? 'the output as a whole, until you approve it' : '',
    'every statement that is not a figure next to a file citation',
  ].filter(Boolean);
  if (!done.length && !i.citations.web && !i.dataOutputs && !i.approvalPending) return null;
  return { id: 'coverage', verdict: 'warn', reason: `Checked automatically: ${done.join(', ') || 'nothing'}. Not checked: ${not.join(', ')}.` };
}
