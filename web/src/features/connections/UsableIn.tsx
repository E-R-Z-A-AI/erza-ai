import { useState } from 'react';
import type { ProjectsResponse } from '../../../../contracts/api.ts';
import type { ConnectionView } from '../../../../contracts/connections.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

export function UsableIn({ c, onChanged }: { c: ConnectionView; onChanged: () => Promise<void> }) {
  const projects = useResource<ProjectsResponse>('/api/projects').data?.projects ?? [];
  const links = c.projects ?? null;
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState<string[] | null>(links);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = links === null ? 'every project' : links.length === 0 ? 'no project' : links.map((id) => projects.find((p) => p.id === id)?.name ?? 'a removed project').join(', ');
  const flip = (id: string) => setChosen((x) => ((x ?? []).includes(id) ? (x ?? []).filter((y) => y !== id) : [...(x ?? []), id]));
  const save = async () => {
    setBusy(true); setError(null);
    try { await api(`/api/connections/${c.id}/projects`, { method: 'PUT', body: { projects: chosen } }); setEditing(false); await onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-body">
        <span className="text-faint">Usable in</span><Bidi>{names}</Bidi>
        <Button tone="quiet" onClick={() => { setChosen(links); setEditing(!editing); }} aria-label={`Change where ${c.name} is usable`}>Change</Button>
      </div>
      {editing && (
        <fieldset className="space-y-1">
          <legend className="sr-only">Usable in</legend>
          <label className="flex min-h-[44px] items-center gap-2 text-body"><input type="radio" name={`use-${c.id}`} className="size-4 accent-live" checked={chosen === null} onChange={() => setChosen(null)} />Every project</label>
          <label className="flex min-h-[44px] items-center gap-2 text-body"><input type="radio" name={`use-${c.id}`} className="size-4 accent-live" checked={chosen !== null} onChange={() => setChosen(chosen ?? [])} />Chosen projects</label>
          {chosen !== null && projects.filter((p) => !p.personal).map((p) => (
            <label key={p.id} className="ms-6 flex min-h-[44px] items-center gap-2 text-body"><input type="checkbox" className="size-4 accent-live" checked={chosen.includes(p.id)} onChange={() => flip(p.id)} /><Bidi>{p.name}</Bidi></label>
          ))}
          {error && <p className="text-note text-bad">{error}</p>}
          <Button tone="primary" busy={busy} onClick={() => void save()}>Save</Button>
        </fieldset>
      )}
    </div>
  );
}
