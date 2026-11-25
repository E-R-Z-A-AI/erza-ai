import { Download, Pause, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import type { MemoryResponse, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, Details, Panel, cx } from '../../shared/ui.tsx';
import { entrySize, toldIds, type Act } from './model.ts';

function Meter({ label, used, of, note }: { label: string; used: number; of: number; note?: string }) {
  const share = of > 0 ? Math.min(1, used / of) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-body"><span className="font-medium">{label}</span><span className="text-meta text-muted tabular-nums">{used.toLocaleString()} / {of.toLocaleString()}</span></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={Math.min(used, of)} className="h-1.5 overflow-hidden rounded-full bg-sunk ring-1 ring-inset ring-rule">
        <div className={cx('h-full rounded-full transition-[width]', used > of ? 'bg-warn' : 'bg-ink/70')} style={{ width: `${share * 100}%` }} />
      </div>
      {note && <div className="text-meta text-faint">{note}</div>}
    </div>
  );
}

// What a new session in the open project is given, and the switches that withhold it.
export function ToldPanel({ data, project, busy, act, onExport, state }: { data: MemoryResponse; project: ProjectListItem | null; busy: string | null; act: Act; onExport: () => void; state?: ReactNode }) {
  const excluded = project ? data.excludedProjects.includes(project.id) : false;
  const relevant = data.entries.filter((e) => e.projectId === null || e.projectId === project?.id);
  const told = new Set(toldIds(relevant, data.budget.contextChars));
  const toldChars = relevant.filter((e) => told.has(e.id)).reduce((n, e) => n + entrySize(e), 0);
  const left = relevant.length - told.size;
  const withheld = data.paused || excluded;
  return (
    <Panel label="What chats are told" title="What chats are told" action={state}>
      <div className="space-y-4 p-4">
        <p role="status" className="text-body text-muted">
          {data.paused ? 'Memory is paused: new chats are told nothing from it. Nothing is deleted.'
            : excluded ? <>Memory is off for <Bidi>{project?.name}</Bidi>: its chats are told nothing from it.</>
            : project ? <>A new chat in <Bidi>{project.name}</Bidi> is told your profile and the memories below, before its request.</>
            : 'A new chat is told your profile and the memories for its project, before its request.'}
        </p>
        <div className={cx('space-y-3', withheld && 'opacity-50')}>
          <Meter label="Profile" used={Math.min(data.identity.trim().length, data.budget.identityChars)} of={data.budget.identityChars} />
          <Meter label="Memories" used={toldChars} of={data.budget.contextChars}
            note={project ? `${told.size} told${left ? `, ${left} left out` : ''}. All while they fit; past that, the ones closest to the request come first, newer before older.` : 'Open a project to see which ones fit.'} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={data.paused ? Play : Pause} busy={busy === 'paused'} aria-pressed={data.paused}
            onClick={() => void act('paused', () => api<MemoryResponse>('/api/memory/paused', { method: 'PUT', body: { paused: !data.paused } }))}>{data.paused ? 'Resume memory' : 'Pause memory'}</Button>
          {project && (
            <Button icon={excluded ? Play : Pause} busy={busy === 'excluded'} aria-pressed={excluded}
              onClick={() => void act('excluded', () => api<MemoryResponse>(`/api/memory/projects/${project.id}/excluded`, { method: 'PUT', body: { excluded: !excluded } }))}>{excluded ? 'Use here' : 'Off for this project'}</Button>
          )}
          <Button tone="quiet" icon={Download} onClick={onExport}>Export</Button>
        </div>
        {data.proposals && data.chatCloud && (
          <label className="flex items-start gap-2 text-note text-muted">
            <input type="checkbox" className="mt-0.5 size-4" checked={data.cloudProposals} disabled={busy === 'cloud'}
              onChange={() => void act('cloud', () => api<MemoryResponse>('/api/memory/cloud-proposals', { method: 'PUT', body: { on: !data.cloudProposals } }))} />
            <span>Let the chat model at <Bidi>{data.chatCloud}</Bidi> read each finished turn (your request and the reply, secrets removed) to propose memories. Off: proposals come from ERZA's own rules on this computer.</span>
          </label>
        )}
        <Details>
          <p className="text-note text-muted">
            {data.proposals ? 'After a chat you start finishes, ERZA proposes what to remember. Never for scheduled runs or team helpers, nor while memory is paused or off here.' : 'Proposals after a chat are turned off (ACC_MEMORY_PROPOSALS).'}
          </p>
          <p className="text-note text-muted">Kept as plain files in <span className="font-mono break-all"><Bidi>{data.dir}</Bidi></span>; you can edit them there too.</p>
        </Details>
      </div>
    </Panel>
  );
}
