import type { CardActual, CardEstimate } from '../../../../contracts/estimate.ts';
import { dollars, minutesWords, spentWords } from './estimateWords.ts';

const CELL = 'py-1 pe-3 align-top text-start';

// The estimate beside what the runs actually used; unreported cost reads "unknown", never $0.
export function EstimateTable({ estimate, actual }: { estimate: CardEstimate | null; actual: CardActual }) {
  const none = 'no estimate';
  const rows: [string, string, string][] = [
    ['Cost', estimate ? dollars(estimate.usd) : none, spentWords(actual)],
    ['Agent time', estimate ? minutesWords(estimate.minutes) : none, minutesWords(actual.agentMinutes)],
    ['Reviews', estimate ? String(estimate.reviewRounds) : none, String(actual.rounds)],
    ['Waiting for review', '', minutesWords(actual.reviewWaitMinutes)],
    ['Blocked', '', minutesWords(actual.blockedMinutes)],
    ['Start to done', '', actual.cycleMinutes === null ? 'not done yet' : minutesWords(actual.cycleMinutes)],
  ];
  return (
    <table className="w-full text-note">
      <caption className="sr-only">Estimate and actual</caption>
      <thead><tr className="text-label font-medium text-faint"><th scope="col" className={CELL}><span className="sr-only">Measure</span></th><th scope="col" className={CELL}>Estimate</th><th scope="col" className={CELL}>Actual</th></tr></thead>
      <tbody>{rows.map(([label, est, act]) => <tr key={label} className="border-t border-rule"><th scope="row" className={`${CELL} font-medium`}>{label}</th><td className={`${CELL} text-muted`}>{est}</td><td className={CELL}>{act}</td></tr>)}</tbody>
    </table>
  );
}
