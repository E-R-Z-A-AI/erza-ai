import { Plus, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import type { AgentProfile, AgentProfileResponse, SessionsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { useResource } from '../../shared/useResource.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { AddAgent, type AddChoice } from './AddAgent.tsx';
import { agentActivity } from './activity.ts';
import { agentLook, groupLook, inUse, noAgentReady } from './agentStatus.ts';
import { chatWith } from './agentPlace.ts';
import { AgentRow } from './AgentRow.tsx';
import { BuiltinGroup } from './BuiltinGroup.tsx';
import { LOCAL_GLYPH, ONLINE_GLYPH, PROGRAM_GLYPH } from './glyphs.ts';
import { ProfileForm } from './ProfileForm.tsx';
import { useAgentProfiles, useHealth } from './ProfileSelect.tsx';
import { ProviderGroup } from './ProviderGroup.tsx';

type Open = { kind: 'add'; choice: AddChoice | null } | { kind: 'hand' } | { kind: 'edit'; definition: AgentProfileResponse['definition'] } | null;

const bucketOf = (p: AgentProfile) => (p.runtime === 'acp' ? 'programs' : p.local ? 'local' : 'online');
const BUCKETS = [
  { id: 'local', name: 'On this computer', icon: LOCAL_GLYPH },
  { id: 'online', name: 'Online models', icon: ONLINE_GLYPH },
  { id: 'programs', name: 'Agent programs', icon: PROGRAM_GLYPH },
] as const;

export function AgentsSection({ onGo, onDownload }: { onGo: (view: string) => void; onDownload: () => void }) {
  const top = useRef<HTMLElement>(null);
  const { profiles, runtimes, error, reload } = useAgentProfiles();
  const { data: health, reload: reloadHealth } = useHealth();
  const sessions = useResource<SessionsResponse>('/api/sessions').data?.sessions ?? [];
  const [open, setOpen] = useState<Open>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const edit = async (id: string) => {
    try { setOpen({ kind: 'edit', definition: (await api<AgentProfileResponse>(`/api/agents/profiles/${encodeURIComponent(id)}`)).definition }); } catch (e) { setFailure((e as Error).message); }
  };
  const remove = async (p: AgentProfile) => {
    if (!window.confirm(`Remove the agent ${p.label}? Chats started with it can no longer be continued.`)) return;
    try { await api(`/api/agents/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); await reload(); } catch (e) { setFailure((e as Error).message); }
  };
  const add = () => { setOpen({ kind: 'add', choice: null }); top.current?.scrollIntoView({ block: 'start' }); };

  if (!profiles) return error ? <Notice tone="bad" title="Agents did not load">{error}</Notice> : null;
  const runtime = (id: string) => runtimes.find((r) => r.id === id)?.label ?? id;
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? profiles.filter((p) => [p.label, p.model ?? '', p.service ?? '', runtime(p.runtime)].some((t) => t.toLocaleLowerCase().includes(needle))) : profiles;
  const only = needle ? new Set(shown.map((p) => p.id)) : null;
  const builtinCount = profiles.filter((p) => p.builtin).length;
  const yours = profiles.filter((p) => !p.builtin);
  const builtIn = runtimes.map((r) => ({ r, items: profiles.filter((p) => p.builtin && p.runtime === r.id) })).filter((g) => g.items.some((p) => !only || only.has(p.id)));
  const added = BUCKETS.map((b) => ({ b, items: shown.filter((p) => !p.builtin && bucketOf(p) === b.id) })).filter((g) => g.items.length > 0);
  const nothingReady = noAgentReady(profiles, health) === true;
  const recheck = async () => { await Promise.all([reload(), reloadHealth()]); };
  const busyOf = (ids: string[]) => inUse(sessions, ids);

  return (
    <section ref={top} aria-labelledby="agents-title" className="scroll-mt-4 space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="agents-title" className="text-title font-semibold text-ink">Agents</h2>
          <p className="max-w-[60ch] text-body text-muted text-pretty">
            {nothingReady ? 'No agent is ready yet. The first fix is below.' : 'I hand your work to these. I only say ready when I have checked.'}
          </p>
        </div>
        {open?.kind !== 'add' && <Button tone="primary" icon={Plus} onClick={() => add()}>Add agent</Button>}
      </header>

      <div className="min-w-0 space-y-4">
        {(failure || error) && <Notice tone="bad" title="That did not work">{failure ?? error}</Notice>}
        {open?.kind === 'add' && <AddAgent key={open.choice ?? 'any'} initial={open.choice} runtimes={runtimes} onClose={() => setOpen(null)} onByHand={() => setOpen({ kind: 'hand' })}
          onSaved={() => void reload()} onChat={(p) => chatWith(p, onGo)} onModels={onDownload} />}
        {(open?.kind === 'hand' || open?.kind === 'edit') && (
          <ProfileForm key={open.kind === 'edit' ? open.definition?.id : 'new'} definition={open.kind === 'edit' ? open.definition : null} runtimes={runtimes}
            onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); void reload(); }} />
        )}

        <label className="flex items-center gap-2.5 rounded-[14px] bg-bubble px-3.5 focus-within:ring-1 focus-within:ring-accent">
          <Search aria-hidden className="size-[18px] shrink-0 text-faint" />
          <span className="sr-only">Find an agent or model</span>
          <input data-search type="search" dir="auto" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an agent or model" className="min-w-0 flex-1 bg-transparent py-3 text-body text-ink outline-none placeholder:text-faint" />
        </label>

        <section aria-label="Built in">
          <h3 className="mb-0.5 text-heading font-semibold text-ink">Built in<span className="ms-1.5 font-normal text-faint">{builtinCount}</span></h3>
          {builtIn.length === 0 ? <p className="py-4 text-body text-muted">{needle ? 'Nothing matches that.' : 'No program is installed here.'}</p> : builtIn.map(({ r, items }) => (
            <BuiltinGroup key={r.id} runtimeId={r.id} runtime={r.label} profiles={items} only={only} activity={agentActivity(sessions, items.map((p) => p.id))}
              busy={busyOf(items.map((p) => p.id))} health={health} onChat={(p) => chatWith(p, onGo)} onCheck={recheck} />
          ))}
        </section>

        <section aria-label="Added by you">
          <h3 className="mb-0.5 text-heading font-semibold text-ink">Added by you<span className="ms-1.5 font-normal text-faint">{yours.length}</span></h3>
          {added.length === 0 ? (
            <p className="border-t border-rule py-4 text-body text-muted">{needle ? 'Nothing matches that.' : 'None yet. Add a model or a program with Add agent; each ends with a check.'}</p>
          ) : added.map(({ b, items }) => (
            <ProviderGroup key={b.id} icon={b.icon} name={b.name} profiles={items} open={!!needle || added.length === 1} onCheck={recheck} onEdit={(id) => void edit(id)}
              look={groupLook(items.map((p) => agentLook(p, { busy: busyOf([p.id]) })))}>
              {items.map((p) => (
                <AgentRow key={p.id} profile={p} activity={agentActivity(sessions, p.id)} busy={busyOf([p.id])} runtime={runtime(p.runtime)}
                  onChat={() => chatWith(p, onGo)} onEdit={() => void edit(p.id)} onRemove={() => void remove(p)} />
              ))}
            </ProviderGroup>
          ))}
        </section>
        <p className="max-w-[80ch] text-note text-muted">Built-in agents come from the programs installed here, one per model each program lists. They use that program's own sign-in and service.</p>
      </div>
    </section>
  );
}
