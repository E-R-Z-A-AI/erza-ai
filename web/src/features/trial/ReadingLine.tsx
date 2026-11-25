import type { TrialSessionReading } from '../../../../contracts/api.ts';
import { Bidi, StateText } from '../../shared/ui.tsx';
import { READING_LOOK } from './look.ts';

// ERZA's reading of one session with the facts it stands on; nothing is shown when no fact supports one.
export function ReadingLine({ reading }: { reading: TrialSessionReading | null }) {
  if (!reading) return null;
  return (
    <p className="text-meta text-muted">
      <span className="text-faint">ERZA’s reading: </span><StateText look={READING_LOOK[reading.reading]} />
      <span className="text-faint"> · </span>
      {reading.facts.map((f, i) => <span key={f.id}>{i > 0 && '; '}<Bidi>{i === 0 ? f.text.charAt(0).toUpperCase() + f.text.slice(1) : f.text}</Bidi></span>)}
    </p>
  );
}
