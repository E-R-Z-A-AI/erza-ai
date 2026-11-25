import { useState } from 'react';
import { PERSONA_DENIABLE, type AgentProfile, type PersonaDeniable, type PersonaOverlay, type PersonaPlacement, type ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Combobox } from '../../shared/Combobox.tsx';
import { toastError } from '../../shared/toast.tsx';
import { Bidi, Button, TEXTAREA } from '../../shared/ui.tsx';
import { agentOptions } from '../agents/index.ts';
import { MAY_NOT } from './LimitsFields.tsx';

interface Props { personaId: string; placement: PersonaPlacement; projects: ProjectListItem[]; project: ProjectListItem | null; profiles: AgentProfile[]; onChanged: () => void }

function Where({ personaId, placement, projects, onChanged }: Pick<Props, 'personaId' | 'placement' | 'projects' | 'onChanged'>) {
  const [chosen, setChosen] = useState<string[] | null>(placement.projects);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api(`/api/personas/${personaId}/placement`, { method: 'PUT', body: { projects: chosen } }); onChanged(); } catch (e) { toastError('Could not save where it works', e); } finally { setBusy(false); }
  };
  const flip = (id: string) => setChosen((c) => ((c ?? []).includes(id) ? (c ?? []).filter((x) => x !== id) : [...(c ?? []), id]));
  return (
    <div className="space-y-2">
      <fieldset className="space-y-1.5">
        <legend className="text-label font-medium text-faint">It works in</legend>
        <label className="flex min-h-[44px] items-center gap-2 text-body text-ink"><input type="radio" name="where" className="size-4 accent-live" checked={chosen === null} onChange={() => setChosen(null)} />Every project</label>
        <label className="flex min-h-[44px] items-center gap-2 text-body text-ink"><input type="radio" name="where" className="size-4 accent-live" checked={chosen !== null} onChange={() => setChosen(chosen ?? [])} />Chosen projects</label>
        {chosen !== null && (
          <ul aria-label="Projects" className="ms-6 space-y-1">
            {projects.map((p) => (
              <li key={p.id}><label className="flex min-h-[44px] items-center gap-2 text-body text-ink"><input type="checkbox" className="size-4 accent-live" checked={chosen.includes(p.id)} onChange={() => flip(p.id)} /><Bidi>{p.name}</Bidi></label></li>
            ))}
            {projects.length === 0 && <li className="text-note text-muted">No projects yet.</li>}
          </ul>
        )}
      </fieldset>
      <Button busy={busy} onClick={() => void save()}>Save where it works</Button>
    </div>
  );
}

function Here({ personaId, overlay, project, profiles, onChanged }: { personaId: string; overlay: PersonaOverlay | undefined; project: ProjectListItem; profiles: AgentProfile[]; onChanged: () => void }) {
  const [extra, setExtra] = useState(overlay?.extra ?? '');
  const [profileId, setProfileId] = useState<string | null>(overlay?.profileId ?? null);
  const [denies, setDenies] = useState<PersonaDeniable[]>(overlay?.denies ?? []);
  const [busy, setBusy] = useState(false);
  const url = `/api/personas/${personaId}/placement/${project.id}`;
  const run = async (fn: () => Promise<unknown>, failed: string) => { setBusy(true); try { await fn(); onChanged(); } catch (e) { toastError(failed, e); } finally { setBusy(false); } };
  const flip = (t: PersonaDeniable) => setDenies((d) => (d.includes(t) ? d.filter((x) => x !== t) : [...d, t]));
  return (
    <div className="space-y-3">
      <p className="text-note text-muted">{overlay ? 'Tuned for this project. Everything else is the same as everywhere.' : 'Same as everywhere until you change something here.'}</p>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">Extra instructions here
        <textarea className={`${TEXTAREA} min-h-20`} dir="auto" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Same as everywhere" />
      </label>
      <div className="flex flex-col gap-1 text-label font-medium text-faint">Runs on here
        <Combobox label="Agent here" value={profileId ?? ''} onChange={(v) => setProfileId(v || null)} placeholder="Same as everywhere" options={agentOptions(profiles)} buttonClassName="border-rule-strong bg-paper text-ink" />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-label font-medium text-faint">Also refused here</legend>
        {PERSONA_DENIABLE.map((t) => <label key={t} className="flex min-h-[44px] items-center gap-2 text-body text-ink"><input type="checkbox" className="size-4 accent-live" checked={denies.includes(t)} onChange={() => flip(t)} />{MAY_NOT[t]}</label>)}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" busy={busy} onClick={() => void run(() => api(url, { method: 'PUT', body: { extra, profileId, denies } }), 'Could not save for this project')}>Save for this project</Button>
        {overlay && <Button tone="quiet" busy={busy} onClick={() => void run(() => api(url, { method: 'DELETE' }), 'Could not reset')}>Reset to the same as everywhere</Button>}
      </div>
    </div>
  );
}

export function PersonaPlacementSection({ personaId, placement, projects, project, profiles, onChanged }: Props) {
  const placedHere = project && !project.personal && (placement.projects === null || placement.projects.includes(project.id));
  return (
    <>
      <section aria-label="Where it works" className="space-y-3">
        <h3 className="text-item font-semibold text-ink">6. Where it works</h3>
        <Where personaId={personaId} placement={placement} projects={projects} onChanged={onChanged} />
      </section>
      {placedHere && (
        <section aria-label={`In ${project.name}`} className="space-y-3">
          <h3 className="text-item font-semibold text-ink">In <Bidi>{project.name}</Bidi></h3>
          <Here key={project.id} personaId={personaId} overlay={placement.inProject[project.id]} project={project} profiles={profiles} onChanged={onChanged} />
        </section>
      )}
    </>
  );
}
