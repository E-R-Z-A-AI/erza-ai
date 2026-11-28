import { FileCheck2, Plug, Sparkles, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { addUsage, emptyUsage, isActiveSession, type ArtifactsResponse, type ProviderDescriptor, type SessionEvent, type SessionRecord, type TaskSpend } from '../../../../contracts/api.ts';
import { duration } from '../../shared/format.ts';
import { isPersonalSpace } from '../../shared/personalSpace.ts';
import { costText, taskSpendText, tokensText } from '../../shared/usage.ts';
import { Bidi, Button, PathText, Tabs, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ReviewChanges } from '../isolation/index.ts';
import { ProposedNotice } from '../memory/index.ts';
import { RestorePoints } from '../restore/index.ts';
import { SessionSkillSteps } from '../skills/index.ts';
import { SessionCard } from '../work/index.ts';
import { liveCostOf } from './liveCost.ts';
import { Group, SessionFacts } from './SessionFacts.tsx';
import { SessionEvidence } from './SessionEvidence.tsx';
import { skillOpened } from './timeline.ts';

export function SessionContext({ record, spend, provider, events, onGo, onClose, className, children }: {
  record: SessionRecord; spend?: TaskSpend | null; provider: ProviderDescriptor | null; events: SessionEvent[]; onGo?: (view: string) => void; onClose: () => void; className?: string; children?: ReactNode;
}) {
  const given = record.capabilities;
  const active = isActiveSession(record.status);
  // Read once the turn has settled; a running session has not finished writing.
  const outputs = useResource<ArtifactsResponse>(active ? null : `/api/projects/${record.projectId}/artifacts?origin=agent`).data;
  const written = (outputs?.artifacts ?? []).filter((a) => a.origin.session?.id === record.id);
  const modeLabel = record.bypassed ? 'Bypass (isolated)' : provider?.modes.find((m) => m.value === record.mode)?.label ?? record.mode;
  const usage = emptyUsage();
  for (const e of events) if (e.kind === 'result') addUsage(usage, record.provider, e);
  const runtimeName = () => provider?.name ?? record.provider;
  const memory = given?.memory?.withheld ? `no memory (${given.memory.withheld === 'paused' ? 'memory is paused' : 'memory is off for this project'})` : given?.memory ? [given.memory.identity && 'your profile', given.memory.entries > 0 && `${given.memory.entries} ${given.memory.entries === 1 ? 'memory' : 'memories'}`].filter(Boolean).join(' and ') : '';
  const [tab, setTab] = useState<'summary' | 'tools' | 'files'>('summary');
  const hasTools = Boolean(given && (given.skills.length > 0 || given.mcp.length > 0));
  const shown = tab === 'tools' && !hasTools ? 'summary' : tab;
  const summary = given ? [memory, given.context && 'project context', given.skills.length > 0 && `skills ${given.skills.map((s) => s.name).join(', ')}`, given.mcp.length > 0 && `MCP ${given.mcp.map((m) => m.name).join(', ')}`, given.runtimeMcp && "the agent's own MCP servers"].filter(Boolean).join(' · ') || 'nothing beyond the request' : null;

  return (
    <aside id="session-details" aria-label="Chat details" className={cx('min-w-0 space-y-4 surface px-4 py-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-heading font-semibold">Details</h2>
        <Button tone="quiet" icon={X} aria-label="Close details" onClick={onClose} className="px-2" />
      </div>
      {summary !== null && (
        <div aria-label="Given to this chat" className="text-note">
          <span className="font-semibold text-muted">Given to this chat: </span>{summary}
          {given?.mcpSkipped && <span className="mt-1 block text-warn">{given.mcpSkipped}</span>}
          {given?.hiddenRemoved && <span className="mt-1 block text-muted">{given.hiddenRemoved} hidden character{given.hiddenRemoved === 1 ? ' was' : 's were'} taken out of your memory and project text before the chat was told it.</span>}
        </div>
      )}
      {summary === null && <div className="text-note text-muted">This chat started before the app recorded what it was given.</div>}
      <SessionCard projectId={record.projectId} sessionId={record.id} onGo={onGo} />
      <ReviewChanges sessionId={record.id} active={active} />
      {record.status === 'completed' && !record.unattended && <ProposedNotice sessionId={record.id} project={null} onGo={onGo} />}
      <Tabs label="Chat details" value={shown} onChange={setTab} tabs={[{ value: 'summary', label: 'Summary' }, ...(hasTools ? [{ value: 'tools' as const, label: 'Skills and tools' }] : []), { value: 'files', label: 'Files' }]} />
      {shown === 'summary' && children}
        <div className="space-y-4">
          {shown === 'tools' && given && given.skills.length > 0 && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><Sparkles aria-hidden className="size-3.5" />Skills</h3>
              {given.skillSet && <SessionSkillSteps set={given.skillSet} skills={given.skills} events={events} active={active} />}
              <ul className="space-y-2">
                {given.skills.filter((s) => !given.skillSet?.steps.some((step) => step.id === s.id)).map((s) => {
                  const opened = s.path ? skillOpened(events, s.path) : false;
                  return (
                    <li key={s.id} className="space-y-1">
                      <Bidi className="block text-body font-medium">{s.name}</Bidi>
                      <div className="text-meta text-muted">{opened ? 'The agent opened it.' : s.path ? 'The agent did not open it.' : 'Given; whether the agent opened it is not known.'}</div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {shown === 'tools' && given && given.mcp.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><Plug aria-hidden className="size-3.5" />MCP offered</h3>
              <ul className="text-body">{given.mcp.map((m) => <li key={m.id} className="break-all">{m.name}</li>)}</ul>
            </section>
          )}
          {shown === 'files' && <section className="space-y-1.5">
            <h3 className="flex items-center gap-1.5 text-caption font-semibold text-muted"><FileCheck2 aria-hidden className="size-3.5" />Recorded outputs</h3>
            {active ? <div className="text-meta text-faint">Shown when the turn has finished.</div>
              : written.length === 0 ? <div className="text-meta text-faint">No file this chat wrote with a file tool is unchanged in the project. Files changed by commands are under Artifacts.</div>
              : <ul className="space-y-1">{written.slice(0, 8).map((a) => <li key={a.path} className="flex min-w-0"><PathText path={a.path} /></li>)}</ul>}
            {onGo && !isPersonalSpace(record.projectId) && <button type="button" className="text-meta text-live hover:underline" onClick={() => onGo('artifacts')}>Open Artifacts</button>}
          </section>}
          {shown === 'files' && !active && <SessionEvidence sessionId={record.id} />}
          {shown === 'files' && !active && <RestorePoints projectId={record.projectId} sessionId={record.id} />}
          {shown === 'summary' && <>
            <SessionFacts liveCost={liveCostOf(events, active)} record={record} provider={provider} spend={spend} usage={usage} runtimeName={runtimeName} modeLabel={modeLabel} />
            <Group title="Skills" rows={[

              ...(given && given.skills.length > 0 ? [['Skills given', given.skills.map((s) => `${s.name}: ${s.how === 'native' ? 'given to the agent by name' : s.how ? 'named in the request with its file' : 'given'}`).join('; ')] as [string, ReactNode]] : []),
              ...(given?.skillsRestricted !== undefined ? [['Other skills', given.skillsRestricted ? 'The agent was limited to these skills: it lists and opens no others itself, though their files stay readable.' : 'The agent also kept every skill it finds on its own.'] as [string, ReactNode]] : []),
            ]} />
          </>}
        </div>
    </aside>
  );
}
