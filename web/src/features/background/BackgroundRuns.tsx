import type { BackgroundResponse } from '../../../../contracts/background.ts';
import { Bay, Bidi, StateCell, Strip, When } from '../../shared/ui.tsx';
import { RUN_LOOK, TRIGGERS, UNKNOWN_RUN, usd } from './words.ts';

export function BackgroundRuns({ runs, name }: { runs: BackgroundResponse['runs']; name: (id: string | null) => string }) {
  return (
    <Bay title="Recent background runs" count={runs.length} empty="Nothing has run in the background yet.">
      {runs.map((r) => (
        <Strip key={r.runId} state={<StateCell look={RUN_LOOK[r.status] ?? UNKNOWN_RUN} size="sm" />}>
          <div className="min-w-0 flex-1 px-3 py-1.5">
            <Bidi line className="line-clamp-1 text-item">{name(r.projectId)}</Bidi>
            <div className="flex flex-wrap gap-x-2 text-meta text-muted">
              <span>{r.trigger ? TRIGGERS[r.trigger] ?? r.trigger : 'Started by hand'}</span>
              <When at={r.startedAt} />
              <span>{usd(r.spentUsd)}{r.priced ? '' : ' (estimate)'}</span>
            </div>
            {r.failure && <Bidi line className="line-clamp-2 text-meta text-bad">{r.failure}</Bidi>}
          </div>
        </Strip>
      ))}
    </Bay>
  );
}
