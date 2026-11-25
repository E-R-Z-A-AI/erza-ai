import type { PickValue, RunData } from './valuePicker.ts';
import { DataView } from './DataView.tsx';

// What reaches the step: the values earlier steps keep and what the run started with, real ones when a run is on screen.
export function InputColumn({ picks, run, ran, compact = false }: { picks: PickValue[]; run: RunData | null; ran: boolean; compact?: boolean }) {
  const raw = run ? { inputs: run.input ?? {}, state: Object.fromEntries(picks.filter((x) => x.kind === 'state').map((x) => [x.name, x.sample ?? null])) } : { values: picks.map((x) => x.ref) };
  return (
    <section aria-label="Values from earlier steps" className="space-y-2">
      {!compact && <h3 className="text-heading font-semibold">Input</h3>}
      {compact && <h3 className="text-label font-medium text-faint">Values from earlier steps</h3>}
      <p className="text-note text-muted">
        {ran ? 'From the test run on screen, as the run ended.' : 'No run on screen, so these show only what this step can read. Run the test to see real values.'}
      </p>
      <DataView rows={picks} raw={raw} switchable={!compact} none="No earlier step keeps a value yet, and the run takes no inputs." />
    </section>
  );
}
