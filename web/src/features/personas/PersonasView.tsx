import { Plus, Workflow } from 'lucide-react';
import { useState } from 'react';
import type { FlaggedPersona, PersonaListItem, PersonaPreset, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Button, Notice, PageHeader, Pending, SearchInput } from '../../shared/ui.tsx';
import { useAgentProfiles } from '../agents/index.ts';
import { PersonaEditor } from './PersonaEditor.tsx';
import { blankDraft, draftFromPreset, draftOf, type Draft } from './personaDraft.ts';
import { PersonaCard } from './PersonaCard.tsx';
import { TemplateGallery } from './TemplateGallery.tsx';
import { usePersonas } from './usePersonas.ts';

type Open = { kind: 'edit'; id: string | null; fields: Draft } | { kind: 'gallery' } | null;

export function PersonasView({ project, projects, onGo }: { project: ProjectListItem | null; projects: ProjectListItem[] | null; onGo: (view: string, projectId?: string | null) => void }) {
  const { personas, flagged, error, reload } = usePersonas();
  const { profiles } = useAgentProfiles();
  const [open, setOpen] = useState<Open>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  if (!personas || !profiles) return <div className="space-y-6"><PageHeader title="Personas" /><Pending error={error} failed="Personas did not load" onRetry={() => void reload()} label="Loading personas…" shape="tiles" /></div>;
  const real = (projects ?? []).filter((p) => !p.personal);
  const first = profiles.find((p) => p.available)?.id ?? profiles[0]?.id ?? '';
  const nameOf = (id: string | null) => (id ? personas.find((x) => x.id === id)?.name ?? null : null);
  const runsOn = (id: string) => profiles.find((p) => p.id === id)?.label ?? `${id} (missing)`;
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? personas.filter((p) => [p.identity.name, p.identity.purpose, p.personality.freeText].some((t) => t.toLocaleLowerCase().includes(needle))) : personas;
  const fromTemplate = (t: PersonaPreset | null) => setOpen({ kind: 'edit', id: null, fields: t ? draftFromPreset(t, first) : blankDraft(first) });
  const rebuild = (f: FlaggedPersona) => { const fields = blankDraft(first); setOpen({ kind: 'edit', id: f.id, fields: { ...fields, identity: { ...fields.identity, name: f.name } } }); };
  const remove = async (p: PersonaListItem | FlaggedPersona) => {
    if (!window.confirm(`Remove the persona ${p.name}? Chats that ran as it keep its limits.`)) return;
    try { await api(`/api/personas/${p.id}`, { method: 'DELETE' }); await reload(); } catch (e) { setFailure((e as Error).message); }
  };

  if (open?.kind === 'edit') return <PersonaEditor key={open.id ?? 'new'} id={open.id} initial={open.fields} profiles={profiles} personas={personas} placing={open.id ? { placement: personas.find((p) => p.id === open.id)?.placement ?? { projects: null, inProject: {} }, projects: real, project, onChanged: () => void reload() } : undefined} onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); void reload(); }} />;

  return (
    <div className="space-y-8">
      <PageHeader title="Personas" sub="An agent with a job: its instructions, what it may not do and a monthly budget. Use one in a chat, on a Board card, in a workflow or on a schedule."
        actions={personas.length > 0 && open?.kind !== 'gallery' && <Button tone="primary" icon={Plus} onClick={() => setOpen({ kind: 'gallery' })}>New persona</Button>} />
      {(failure || error) && <Notice tone="bad" title="That did not work">{failure ?? error}</Notice>}
      {flagged.length > 0 && (
        <Notice tone="warn" title={flagged.length === 1 ? 'A persona needs attention' : `${flagged.length} personas need attention`}>
          <p>These no longer pass the checks, so they cannot start. Rebuild one to keep its place on cards and in workflows, or remove it.</p>
          <ul className="mt-2 space-y-2">
            {flagged.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1"><span className="font-medium text-ink">{f.name}</span><span className="block text-label text-muted">{f.reason}</span></span>
                <Button onClick={() => rebuild(f)}>Rebuild</Button>
                <Button tone="quiet" onClick={() => void remove(f)}>Remove</Button>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {(personas.length === 0 || open?.kind === 'gallery') && <TemplateGallery onPick={fromTemplate} title={personas.length === 0 ? 'Start from a role' : 'New persona: start from a role'} />}
      {personas.length > 0 && (
        <section className="space-y-2" aria-label="Your personas">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="flex items-baseline gap-2 text-heading font-semibold text-ink">Your personas<span className="text-body font-normal text-faint">{personas.length}</span></h2>
            {personas.length >= settings.agentSearchFrom && <div className="flex w-full max-w-xs"><SearchInput value={query} onChange={setQuery} placeholder="Find a persona" label="Find a persona" /></div>}
          </div>
          {shown.length === 0 ? <p className="rounded-panel bg-bubble px-4 py-3 text-body text-muted">No persona matches “{query.trim()}”.</p> : (
            <div className="divide-y divide-rule border-y border-rule">
              {shown.map((p) => <PersonaCard key={p.id} p={p} runsOn={runsOn(p.profileId)} next={nameOf(p.next)} project={project} projects={real} onGo={onGo}
                onEdit={() => setOpen({ kind: 'edit', id: p.id, fields: draftOf(p) })} onRemove={() => void remove(p)} />)}
            </div>
          )}
        </section>
      )}
      {personas.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted">Several personas working together are a workflow: start one from a persona team template.
          <Button icon={Workflow} onClick={() => onGo('workflows')}>Use in a workflow</Button>
        </p>
      )}
    </div>
  );
}
