import { ArrowRight, BookOpen } from 'lucide-react';
import { useState } from 'react';
import type { CheckResult, GettingStartedSteps, LifecycleChecksResponse, ProjectListItem, SetupStateResponse } from '../../../../contracts/api.ts';
import { chooseAddProject, focusNext } from '../../shared/draft.ts';
import { STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, StateCell, Strip } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const HIDDEN = 'acc-getting-started-hidden';
const hidden = () => { try { return localStorage.getItem(HIDDEN) === '1'; } catch { return false; } };
const hide = () => { try { localStorage.setItem(HIDDEN, '1'); } catch { /* private mode: hidden for this visit only */ } };

const TODO: StateLook = { ...STATUS['not-tested'], label: 'To do' };

function prerequisites(checks: CheckResult[]): StateLook {
  const fail = checks.filter((c) => c.state === 'fail').length;
  const warn = checks.filter((c) => c.state === 'warn').length;
  if (fail) return { ...STATUS.failed, label: `${fail} to fix` };
  if (warn) return { ...STATUS.warning, label: `${warn} to look at` };
  return { ...STATUS.verified, label: 'Ready' };
}

interface Step { key: keyof GettingStartedSteps; title: string; text: string; action: string; go: () => void }

// Shown until hidden, done, or setup run to its last screen; a failing prerequisite brings it back until then.
export function GettingStarted({ onGo, project, guide }: { onGo: (view: string, projectId?: string | null) => void; project: ProjectListItem | null; guide: boolean }) {
  const { data } = useResource<LifecycleChecksResponse>('/api/lifecycle/checks');
  const setup = useResource<SetupStateResponse>('/api/setup?only=state');
  const [dismissed, setDismissed] = useState(hidden);
  if (!data || (!setup.data && !setup.error) || (setup.data?.state.finishedAt && setup.data.state.step === 'done')) return null;
  const broken = data.checks.some((c) => c.state === 'fail');
  const allDone = Object.values(data.steps).every(Boolean);
  if (!broken && (dismissed || allDone)) return null;

  const steps: Step[] = [
    { key: 'profile', title: 'Tell ERZA about you', text: 'A short profile every chat reads.', action: 'Open Memory', go: () => onGo('memory') },
    { key: 'project', title: 'Add your first project', text: 'A repository, or a new folder for any kind of work.', action: 'Add a project', go: () => { chooseAddProject('register'); focusNext('projects', 'add'); onGo('projects'); } },
    { key: 'chat', title: 'Start your first chat', text: 'Risky steps wait for your yes.', action: project ? 'New chat' : 'Choose a project', go: () => onGo(project ? 'sessions' : 'projects', project?.id ?? null) },
    { key: 'models', title: 'Optional: set up model services', text: 'Quick setup picks models that fit this computer, for search, voice and quick answers. Agents work without them.', action: 'Quick setup', go: () => { focusNext('models', 'services'); onGo('models'); } },
  ];
  const attention = data.checks.filter((c) => c.state === 'fail' || c.state === 'warn');
  const look = prerequisites(data.checks);

  return (
    <Bay title="Getting started" count={steps.filter((s) => !data.steps[s.key]).length}
      action={(
        <div className="flex items-center gap-2">
          {guide && <Button tone="quiet" icon={BookOpen} onClick={() => onGo('guide', null)}>Open the guide</Button>}
          {!broken && <Button tone="quiet" onClick={() => { hide(); setDismissed(true); }}>Hide</Button>}
        </div>
      )}>
      {attention.length > 0 && <Strip label="Prerequisites" state={<StateCell look={look} size="sm" />}>
        <div className="min-w-0 flex-1 px-3 py-1">
          <span className="block text-body font-semibold">Prerequisites on this computer</span>
          <ul className="mt-1 space-y-1 text-note [overflow-wrap:anywhere]">
            {attention.map((c) => (
              <li key={c.id}>
                <span className="font-medium text-ink">{c.label}:</span> <Bidi className="text-muted [overflow-wrap:anywhere]">{c.detail}</Bidi>
                {c.fix && <span className="block text-meta text-muted">{c.fix}</span>}
              </li>
            ))}
          </ul>
          <Button tone="quiet" icon={ArrowRight} className="mt-1" onClick={() => { window.location.hash = '#/settings//computer'; }}>See every check</Button>
        </div>
      </Strip>}
      {steps.filter((s) => !data.steps[s.key]).map((s) => (
        <Strip key={s.key} label={s.title} state={<StateCell look={TODO} size="sm" />}
          actions={<Button icon={ArrowRight} onClick={s.go}>{s.action}</Button>}>
          <div className="min-w-0 flex-1 px-3 py-1">
            <span className="block text-body font-semibold">{s.title}</span>
            <span className="block text-note text-muted">{s.text}</span>
          </div>
        </Strip>
      ))}
    </Bay>
  );
}
