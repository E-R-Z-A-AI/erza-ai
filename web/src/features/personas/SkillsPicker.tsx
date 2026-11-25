import { X } from 'lucide-react';
import type { McpConnectionsResponse, SkillsResponse } from '../../../../contracts/api.ts';
import { Combobox } from '../../shared/Combobox.tsx';
import { settings } from '../../shared/settings.ts';
import { Bidi } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { OwnSkills } from './OwnSkills.tsx';
import type { Draft } from './personaDraft.ts';

function Chosen({ label, items, onRemove }: { label: string; items: { id: string; name: string }[]; onRemove: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <ul aria-label={label} className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <li key={i.id} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-live bg-bubble-hi py-1 ps-3 pe-1.5 text-note text-ink">
          <Bidi className="truncate">{i.name}</Bidi>
          <button type="button" aria-label={`Remove ${i.name}`} onClick={() => onRemove(i.id)} className="grid size-5 shrink-0 place-items-center rounded-full text-muted hover:text-ink"><X aria-hidden className="size-3" /></button>
        </li>
      ))}
    </ul>
  );
}

// Library skills join every session of the persona; connections only narrow what each project has switched on.
export function SkillsPicker({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  // shortcut: offers the library's first page only; search the server as you type once libraries outgrow it.
  const skills = useResource<SkillsResponse>('/api/skills');
  const mcp = useResource<McpConnectionsResponse>('/api/mcp/connections');
  const skillName = (id: string) => skills.data?.skills.find((s) => s.id === id)?.name ?? id;
  const mcpName = (id: string) => mcp.data?.connections.find((c) => c.id === id)?.name ?? id;
  const picked = draft.skills.library.map((s) => s.skillId);
  const full = (n: number) => n >= settings.personaListItems;
  const setSkills = (ids: string[]) => onChange({ ...draft, skills: { ...draft.skills, library: ids.map((skillId) => ({ skillId })) } });
  const setMcp = (ids: string[]) => onChange({ ...draft, tools: { ...draft.tools, mcp: ids } });

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-label font-medium text-faint">Skills it always takes, in any project</p>
        <Chosen label="Chosen skills" items={picked.map((id) => ({ id, name: skillName(id) }))} onRemove={(id) => setSkills(picked.filter((x) => x !== id))} />
        {!full(picked.length) && (
          <Combobox label="Add a skill" value="" onChange={(id) => { if (id && !picked.includes(id)) setSkills([...picked, id]); }} placeholder="Find a skill in the library…" className="max-w-sm"
            options={(skills.data?.skills ?? []).filter((s) => !picked.includes(s.id)).map((s) => ({ value: s.id, label: s.name }))} buttonClassName="border-rule-strong bg-paper text-ink" />
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-label font-medium text-faint">Connections it may use</p>
        <p className="max-w-[72ch] text-note text-muted">Empty: every connection its project has switched on. Listing some only narrows that; a connection the project has not switched on stays off.</p>
        <Chosen label="Chosen connections" items={draft.tools.mcp.map((id) => ({ id, name: mcpName(id) }))} onRemove={(id) => setMcp(draft.tools.mcp.filter((x) => x !== id))} />
        {!full(draft.tools.mcp.length) && (
          <Combobox label="Add a connection" value="" onChange={(id) => { if (id && !draft.tools.mcp.includes(id)) setMcp([...draft.tools.mcp, id]); }} placeholder="Find a connection…" className="max-w-sm"
            options={(mcp.data?.connections ?? []).filter((c) => !draft.tools.mcp.includes(c.id)).map((c) => ({ value: c.id, label: c.name }))} buttonClassName="border-rule-strong bg-paper text-ink" />
        )}
      </div>
      <OwnSkills draft={draft} onChange={onChange} />
      <p className="max-w-[72ch] text-note text-muted">None of this can widen what a chat may do: limits and approvals stay as they are.</p>
    </div>
  );
}
