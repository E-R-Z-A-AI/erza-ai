import { BookOpen, ShieldCheck } from 'lucide-react';
import type { RunEntry } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import { Button, Details, Notice, Panel, StateText } from '../../shared/ui.tsx';
import { RunEntries } from './RunEntries.tsx';
import { RUNS_STATE } from './looks.ts';
import { StudyChoices } from './StudyChoices.tsx';
import { useRuns } from './useRuns.ts';

function summary(entries: RunEntry[]): string {
  const starts = entries.filter((e) => e.kind !== 'instructions');
  const unknown = starts.filter((e) => !e.known).length;
  const read = entries.length - starts.length;
  const first = starts.length ? `${plural(starts.length, 'tool')} would start on ${starts.length === 1 ? 'its' : 'their'} own, ${unknown ? `${unknown} new to ERZA` : starts.length === 1 ? 'part of the kit' : 'all part of the kit'}` : 'Nothing here starts on its own';
  return read ? `${first}. ${plural(read, 'instruction file')} the agent reads.` : `${first}.`;
}

export function RunsPanel({ projectId }: { projectId: string }) {
  const runs = useRuns(projectId);
  const { data } = runs;
  const asking = data?.state === 'not-reviewed';
  return (
    <Panel title="What runs here" label="What runs here" action={data && <StateText look={RUNS_STATE[data.state]} />}>
      <div className="space-y-3 p-4">
        <p className="text-note text-muted">Some projects start their own scripts and tools when an agent opens them. ERZA lists them here and runs none of them until you choose.</p>
        {runs.error && <Notice tone="bad" title="Could not read this folder" onRetry={() => void runs.reload()}>{runs.error}</Notice>}
        {data && asking && <Notice tone="warn" title="Choose before the first chat"><StudyChoices /></Notice>}
        {data && data.state === 'study' && <Notice tone="neutral" title="Study mode is on: agents only read">None of this project's tools run and no file changes. Turn it off when you want agents to make changes.</Notice>}
        {data && <p className="text-body text-ink">{summary(data.entries)}</p>}
        {data && data.entries.length > 0 && (asking
          ? <RunEntries entries={data.entries} truncated={data.truncated} />
          : <Details label="What is listed"><RunEntries entries={data.entries} truncated={data.truncated} /></Details>)}
        {data && (
          <div className="flex flex-wrap gap-2">
            {asking && <Button tone="safe" icon={ShieldCheck} busy={runs.busy} onClick={() => void runs.accept()}>Trust this folder</Button>}
            <Button icon={BookOpen} busy={runs.busy} onClick={() => void runs.setStudy(!data.study)}>{data.study ? 'Turn study mode off' : 'Turn study mode on'}</Button>
          </div>
        )}
      </div>
    </Panel>
  );
}
