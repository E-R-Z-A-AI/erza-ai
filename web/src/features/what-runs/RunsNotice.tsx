import { BookOpen, ShieldCheck } from 'lucide-react';
import type { StudySupport } from '../../../../contracts/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { RunEntries } from './RunEntries.tsx';
import { StudyChoices } from './StudyChoices.tsx';
import { StudyNotice } from './StudyNotice.tsx';
import type { Runs } from './useRuns.ts';

// Shown above the composer: the question when what runs here was not reviewed, and the declared limit while study mode is on.
export function RunsNotice({ runs, study, onStudy, onGo }: { runs: Runs; study?: StudySupport; onStudy: () => void; onGo?: (view: string) => void }) {
  const { data } = runs;
  if (!data) return null;
  if (data.state === 'study') {
    return <StudyNotice onGo={onGo} limit={study ? `${study.enforced ? '' : 'Limit of this agent, declared: '}${study.limit}` : undefined} />;
  }
  if (data.state !== 'not-reviewed') return null;
  return (
    <Notice tone="warn" title="This project runs tools of its own">
      <p className="mb-2">Choose how agents work here before the first chat:</p>
      <StudyChoices />
      <div className="mt-3"><RunEntries entries={data.pending} /></div>
      <div className="mt-3 flex flex-wrap gap-2"><Button tone="safe" icon={ShieldCheck} busy={runs.busy} onClick={() => void runs.accept()}>Trust this folder</Button><Button icon={BookOpen} onClick={onStudy}>Use study mode</Button></div>
      {runs.error && <p className="mt-2 text-bad">{runs.error}</p>}
    </Notice>
  );
}
