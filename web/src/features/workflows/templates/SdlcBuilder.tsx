import { Hammer } from 'lucide-react';
import { useState } from 'react';
import type { PersonasResponse, ProjectsResponse } from '../../../../../contracts/api.ts';
import type { WorkflowResponse, WorkflowTemplateInfo } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { Button, INPUT, Notice, Pending } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';

const ROLES = [
  { key: 'builderId', label: 'Builds and fixes each card' },
  { key: 'reviewerId', label: 'Reviews each change' },
] as const;

// The project, two personas and the optional kit and project notes the AI SDLC template asks for, then its two drafts.
export function SdlcBuilder({ template, onCancel, onCreated }: { template: WorkflowTemplateInfo; onCancel: () => void; onCreated: (workflowId: string) => void }) {
  const personasRes = useResource<PersonasResponse>('/api/personas');
  const projectsRes = useResource<ProjectsResponse>('/api/projects');
  const [name, setName] = useState(template.title);
  const [projectId, setProjectId] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [kit, setKit] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!personasRes.data || !projectsRes.data) return <Pending error={personasRes.error ?? projectsRes.error} failed="Personas did not load" onRetry={() => { void personasRes.reload(); void projectsRes.reload(); }} label="Loading personas…" shape="rows" rows={2} />;
  const personas = personasRes.data.personas;
  const projects = projectsRes.data.projects.filter((p) => !p.personal);
  const ready = name.trim() !== '' && projectId !== '' && ROLES.every((r) => picked[r.key]);
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const body = { name: name.trim(), projectId, ...picked, kit, ...(notes.trim() ? { notes: notes.trim() } : {}) };
      onCreated((await api<WorkflowResponse>('/api/workflows/from-sdlc', { method: 'POST', body })).workflow.id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  if (!personas.length) return <div className="space-y-3"><Notice tone="warn" title="This template needs personas">Make one from a ready role first.<a className="mt-2 block font-medium text-live hover:underline" href="#/personas">Make a persona from a role</a></Notice><Button onClick={onCancel}>Back to templates</Button></div>;
  return (
    <form aria-label={`Use ${template.title}`} className="space-y-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <p className="text-body text-ink">{template.summary}</p>
      {error && <Notice tone="bad" title="Not made">{error}</Notice>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Workflow name
          <input className={`bidi ${INPUT}`} dir="auto" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Works in project
          <select className={INPUT} value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
            <option value="">Choose a project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {ROLES.map((r) => (
          <label key={r.key} className="flex flex-col gap-1 text-label font-medium text-faint">{r.label}
            <select className={INPUT} value={picked[r.key] ?? ''} onChange={(e) => setPicked({ ...picked, [r.key]: e.target.value })} required>
              <option value="">Choose a persona</option>
              {personas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        ))}
      </div>
      <label className="flex items-start gap-2 text-body text-ink">
        <input type="checkbox" className="mt-1" checked={kit} onChange={(e) => setKit(e.target.checked)} />
        <span>The project uses the harness kit: commit through its commit check, and leave tasks accept to you.</span>
      </label>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">Notes for the builder (optional)
        <textarea className={`bidi ${INPUT}`} dir="auto" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="How to build and test this project, for example: run dotnet build and dotnet test with -m:1." />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" tone="primary" icon={Hammer} busy={busy} disabled={!ready}>Make the workflow</Button>
        <Button tone="quiet" onClick={onCancel}>Back to templates</Button>
        <span className="text-note text-muted">It makes two drafts, one for each card and the loop. Publish both, the one for each card first.</span>
      </div>
    </form>
  );
}
