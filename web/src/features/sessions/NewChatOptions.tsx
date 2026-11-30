import { Plug, SlidersHorizontal } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { SESSION_STAGES, type McpSuggestion, type ProjectListItem, type ProjectMcpResponse, type ProjectSkillsResponse, type ProviderStatus, type SessionStage } from '../../../../contracts/api.ts';
import { Popover, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { WorkflowPicker } from '../assistant/index.ts';
import { SessionSkillPicker, type ChosenSkillSet } from '../skills/index.ts';
import { ApprovalPolicy } from './ApprovalPolicy.tsx';

export interface ChatOptions { stage: SessionStage | null; mcpIds: string[] | null; skillIds: string[] | null; skillSet: ChosenSkillSet | null; isolate: boolean; workflow: { id: string; name: string } | null }
export const NO_OPTIONS: ChatOptions = { stage: null, mcpIds: null, skillIds: null, skillSet: null, isolate: false, workflow: null };

const STAGE_LABEL: Record<SessionStage, string> = { explore: 'Explore', plan: 'Plan', build: 'Build', review: 'Review', write: 'Write' };

// What the session is given beyond the message, behind one button so the box stays a box.
export function NewChatOptions({ project, prompt, provider, skills, mcpSuggestion, value, lead, onChange, onGo, onChanged }: {
  project: ProjectListItem; prompt: string; provider: ProviderStatus | null; skills: ProjectSkillsResponse | null; mcpSuggestion: McpSuggestion | null;
  // Who works on it and how: the first thing in the panel.
  lead?: ReactNode; value: ChatOptions; onChange: (patch: Partial<ChatOptions>) => void; onGo?: (view: string) => void; onChanged: () => void;
}) {
  const id = useId();
  const mcp = useResource<ProjectMcpResponse>(`/api/projects/${project.id}/mcp`).data;
  const context = Boolean(project.description || project.goals || project.items.some((i) => !i.done));
  const missing = (skills?.missing.length ?? 0) + (mcp?.missing.length ?? 0);
  const mcpPicked = value.mcpIds ?? mcpSuggestion?.suggested ?? null;
  const set = [value.stage, value.isolate, value.workflow].filter(Boolean).length;
  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" title="Agent, permissions, effort, skills and connections"
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-note text-muted transition-colors hover:bg-sunk hover:text-ink">
        <SlidersHorizontal aria-hidden className="size-4" /><span className="max-sm:sr-only">Options</span>
        {set > 0 && <span className="rounded-full bg-sunk px-1.5 text-label font-semibold text-ink">{set}<span className="sr-only"> set</span></span>}
      </button>
      <Popover id={id} label="Options" className="sm:w-[min(28rem,calc(100vw-2rem))]">
        {() => (
          <div id="new-chat-options" className="space-y-3 px-4 py-3.5 text-note">
            {lead}
            <WorkflowPicker projectId={project.id} value={value.workflow?.id ?? ''} onChange={(wid, name) => onChange({ workflow: wid ? { id: wid, name: name ?? wid } : null })} />
            <div className="flex flex-wrap items-center gap-2 text-meta">
              <span id={`${id}-stage`} className="font-medium text-faint">Kind of work</span>
              <div role="radiogroup" aria-labelledby={`${id}-stage`} className="flex flex-wrap gap-1 rounded-box bg-sunk p-1">
                {[null, ...SESSION_STAGES].map((s) => (
                  <button key={s ?? 'any'} type="button" role="radio" aria-checked={value.stage === s} onClick={() => onChange({ stage: s })}
                    className={cx('h-7 rounded-cell px-2.5 font-medium transition-colors', value.stage === s ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink')}>
                    {s ? STAGE_LABEL[s] : 'Any'}
                  </button>
                ))}
              </div>
            </div>
            <div aria-label="Given to the chat" className="space-y-1.5">
              {context && <div>The project's description, goals and open items.</div>}
              <SessionSkillPicker projectId={project.id} prompt={prompt} stage={value.stage} onChange={(skillIds, skillSet) => onChange({ skillIds, skillSet })} />
              {provider && skills && skills.skills.length > 0 && (provider.capabilities.skillAllowlist
                ? <div className="text-muted">{provider.name} sees only the skills ticked here.</div>
                : <div className="text-warn">{provider.name} cannot be limited to these skills: they are named in the prompt, and it still finds its own.</div>)}
              {onGo && !project.personal && <button type="button" className="text-live hover:underline" onClick={() => onGo('skills')}>Turn on more skills for this project</button>}
              <div className="flex flex-wrap items-center gap-1.5">
                <Plug aria-hidden className="size-3.5 text-faint" />
                {mcp && mcp.connections.length > 1
                  ? (
                    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <legend className="sr-only">MCP connections given to the chat</legend>
                      {mcp.connections.map((c) => {
                        const on = !mcpPicked || mcpPicked.includes(c.id);
                        return (
                          <label key={c.id} className="inline-flex items-center gap-1.5 break-all">
                            <input type="checkbox" checked={on} className="size-4 shrink-0 accent-live"
                              onChange={() => onChange({ mcpIds: mcp.connections.map((x) => x.id).filter((id) => (id === c.id ? !on : !mcpPicked || mcpPicked.includes(id))) })} />
                            {c.name}
                          </label>
                        );
                      })}
                    </fieldset>
                  )
                  : mcp && mcp.connections.length > 0
                    ? <span>1 MCP connection: <span className="break-all">{mcp.connections[0].name}</span></span>
                    : <span className="text-muted">No MCP connection enabled.</span>}
                {onGo && !project.personal && <button type="button" className="text-live hover:underline" onClick={() => onGo('mcp')}>Choose MCP</button>}
              </div>
              {value.mcpIds === null && mcpSuggestion && <div className="text-muted">Suggested for this request: {mcpSuggestion.reason}. Tick or untick to change it.</div>}
              {mcp && mcp.connections.length > 0 && provider && !provider.capabilities.mcp && <div className="text-warn">{provider.name} does not take MCP connections from here, so these are not offered to it.</div>}
              {mcp && mcp.connections.length > 0 && provider && provider.capabilities.mcp && !provider.capabilities.approvals && <div className="text-warn">{provider.name} cannot ask for approval here, so it refuses any MCP tool call that needs one.</div>}
              {missing > 0 && <div className="text-warn">{missing} turned on for this project can no longer be found and will be left out.</div>}
            </div>
            {project.git?.isRepository && (
              <label className="flex items-start gap-2 text-meta">
                <input type="checkbox" checked={value.isolate} onChange={(e) => onChange({ isolate: e.target.checked })} className="mt-0.5 size-4 shrink-0 accent-live" />
                <span>
                  <span className="font-medium text-ink">Work in a separate copy (git worktree)</span>
                  <span className="block text-muted">The chat works on a new branch from the current commit{project.git.branch ? <> of <code>{project.git.branch}</code></> : null}, in a folder outside the project. Uncommitted changes in your checkout are not copied{project.git.changedFiles ? ` (${project.git.changedFiles} now)` : ''}. Afterwards you review the changes and merge, keep or discard them.</span>
                </span>
              </label>
            )}
            <ApprovalPolicy project={project} onChanged={onChanged} />
          </div>
        )}
      </Popover>
    </>
  );
}
