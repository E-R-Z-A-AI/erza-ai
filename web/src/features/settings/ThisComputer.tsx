import type { ReactNode } from 'react';
import type { HealthResponse, SettingsMachine } from '../../../../contracts/api.ts';
import { Bay, Facts, PathText } from '../../shared/ui.tsx';
import { PairDevice } from './PairDevice.tsx';
import { RunSetupAgain } from '../setup/index.ts';
import { UpdatePanel, type useRestart } from '../update/index.ts';

export function ThisComputer({ machine, health, restart }: { machine: SettingsMachine; health: HealthResponse | null; restart: ReturnType<typeof useRestart> }) {
  const rows: [string, ReactNode][] = [
    ['ERZA', <span className="font-mono text-note">{machine.version || 'Unknown'}</span>],
    ['Node.js', <span className="font-mono text-note">{machine.node}</span>],
    ['Data folder', <PathText path={machine.dataDir} />],
    ['Saved settings', <PathText path={machine.settingsFile} />],
    ['Backups', <span className="flex min-w-0 flex-col"><PathText path={machine.backupDir} /><span className="text-meta text-muted">The last {machine.backupKeep} are kept.</span></span>],
    ['Separate copies', <span className="flex min-w-0 flex-col"><PathText path={machine.isolationDir} /><span className="text-meta text-muted">New separate copies are kept outside ERZA's own folder, so an agent working in one is not next to ERZA's keys. Copies you already have stay where they are until you merge, keep or discard them.</span></span>],
    ...(health?.tools ?? []).map((t): [string, ReactNode] => [t.label, t.found ? <span className="font-mono text-note">{t.version ?? t.path}</span> : <span className="text-muted">Not found</span>]),
  ];
  return (
    <Bay title="This computer" sub="Where ERZA keeps its data and what it runs on. Change these in your startup environment.">
      <UpdatePanel restart={restart} />
      <div className="px-4 py-3.5"><Facts rows={rows} /></div>
      <RunSetupAgain />
      <PairDevice />
    </Bay>
  );
}
