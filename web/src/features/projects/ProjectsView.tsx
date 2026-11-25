import { ArrowRight, ArrowRightLeft, CircleUserRound, FolderGit2, FolderPlus, FolderSearch, Layers, Wrench, NotebookPen, Pencil, Save, Trash2, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { HealthResponse, ProjectKind, ProjectListItem, WorkspaceResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { takeFocus } from '../../shared/draft.ts';
import { PERSONAL_NAME } from '../../shared/personalSpace.ts';
import { lookOf, STATUS, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, Dialog, Field, INPUT, Notice, PageHeader, PathText, Pending, ProjectMark, StateCell, StateText, Strip, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { OrphanWorktrees } from '../isolation/index.ts';
import { AddProject } from './AddProject.tsx';
import { DiscoverProjects } from './DiscoverProjects.tsx';
import { ProjectAliases } from './ProjectAliases.tsx';
import { ProjectFolder } from './ProjectFolder.tsx';
import { SampleBadge, SampleControl } from '../sample/index.ts';

// Breaks after dots, so "2.56.0.windows.3" wraps between parts, never inside a word.
const versionText = (v: string) => v.split(/(?<=\.)/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));

// What kind of project it is, written plainly; only a real problem with the folder is stamped as a state.
function projectSort(p: ProjectListItem): { category: { label: string; icon: LucideIcon } } | { state: StateLook } {
  if (!p.exists) return { state: { ...STATUS.failed, label: 'Missing' } };
  if (p.kind === 'general') return { category: { label: 'General', icon: NotebookPen } };
  if (!p.harness) return { state: STATUS.unknown };
  if (p.harness.layout === 'earlier') return { state: { ...STATUS.warning, label: 'Old layout' } };
  if (p.harness.layout === 'none') return { category: { label: 'No harness', icon: FolderGit2 } };
  return { category: { label: 'Harness', icon: Layers } };
}

const parentOf = (path: string) => path.split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] ?? path;

const PROFILE: Record<string, string> = { core: 'core checks', full: 'all checks' };
// A kit stamp reads "<version> <date> profile=<p>".
const kitWords = (stamp: string) => stamp.replace(/\s*profile=(\S+)/, (_, p: string) => `, ${PROFILE[p] ?? `${p} profile`}`);

export function ProjectsView({ projects, current, health, onChanged, onOpen, onSwitch, onPersonal }: { projects: ProjectListItem[] | null; current: string | null; health: HealthResponse | null; onChanged: () => Promise<void>; onOpen: (id: string) => void; onSwitch: (id: string) => void; onPersonal: () => void }) {
  const workspace = useResource<WorkspaceResponse>('/api/workspace').data;
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string; kind: ProjectKind; aliases: string[]; area: string } | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [adding, setAdding] = useState(() => takeFocus('projects') === 'add');
  const open = adding || projects?.length === 0;

  const act = async (run: () => Promise<unknown>) => {
    setError(null);
    try { await run(); await onChanged(); }
    catch (e) { setError((e as Error).message); }
  };
  const remove = (id: string) => act(async () => { await api(`/api/projects/${id}`, { method: 'DELETE' }); setRemoving(null); });
  const save = () => editing && act(async () => { await api(`/api/projects/${editing.id}`, { method: 'PATCH', body: { name: editing.name, kind: editing.kind, aliases: editing.aliases, area: editing.area } }); setEditing(null); });
  const areas = [...new Set((projects ?? []).flatMap((p) => (p.area ? [p.area] : [])))].sort((a, b) => a.localeCompare(b));
  // Grouped only once the person has filed a project under an area; until then one list, as before.
  const currentFirst = (items: ProjectListItem[]) => [...items.filter((p) => p.id === current), ...items.filter((p) => p.id !== current)];
  const groups = (areas.length
    ? [...areas.map((a) => ({ title: a, items: (projects ?? []).filter((p) => p.area === a) })), { title: 'No area', items: (projects ?? []).filter((p) => !p.area) }].filter((g) => g.items.length)
    : [{ title: 'Your projects', items: projects ?? [] }]).map((g) => ({ ...g, items: currentFirst(g.items) }));

  return (
    <div className="space-y-6">
      <PageHeader title="Projects" sub={<>A project is a folder: a repository you add, or a new folder for research, planning or writing. Nothing else on the machine is scanned.</>}
        actions={<><Button icon={FolderSearch} aria-expanded={finding} onClick={() => setFinding(!finding)}>Find my projects</Button><Button tone="primary" icon={FolderPlus} aria-expanded={open} onClick={() => setAdding(!open)}>Add a project</Button></>} />

      <SampleControl onChanged={onChanged} quiet />
      {finding && <DiscoverProjects onChanged={onChanged} onClose={() => setFinding(false)} />}
      {open && <AddProject workspace={workspace} onChanged={onChanged} onOpen={onOpen} />}

      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {projects === null && <Pending error={null} failed="" onRetry={() => {}} label="Loading your projects…" shape="rows" rows={3} />}
      {projects !== null && groups.map((g, i) => (
      <Bay key={g.title} tiles title={<Bidi>{g.title}</Bidi>} count={g.items.length} empty={i > 0 && 'No project added yet.'}>
        {i === 0 && (
          <Strip label={`${PERSONAL_NAME} (no folder)`} state={<span className="inline-flex items-center gap-1.5 text-meta text-muted"><CircleUserRound aria-hidden className="size-3.5" />Your own space</span>}
            actions={<Button icon={ArrowRight} aria-label={`Open ${PERSONAL_NAME}`} onClick={onPersonal}>Open</Button>}>
            <div className="min-w-0 flex-1 px-3 py-1.5">
              <span className="display text-title font-medium">{PERSONAL_NAME} <span className="text-body font-normal text-muted">(no folder)</span></span>
              <p className="text-meta text-muted">Chats and notes that belong to no project.</p>
            </div>
          </Strip>
        )}
        {i === 0 && g.items.length === 0 && <p className="self-center rounded-panel bg-bubble px-4 py-3 text-body text-muted">No project added yet.</p>}
        {g.items.map((p) => {
          const sort = projectSort(p);
          return (
            <div key={p.id} className={cx('space-y-1', p.id === current && 'rounded-panel ring-2 ring-live/60')}>
              <Strip
                label={p.name}
                state={'state' in sort ? <StateCell look={sort.state} size="sm" /> : <span className="inline-flex items-center gap-1.5 text-meta text-muted"><sort.category.icon aria-hidden className="size-3.5" />{sort.category.label}</span>}
                actions={<>
                  <Button icon={ArrowRight} disabled={!p.exists} onClick={() => onOpen(p.id)}>Open</Button>
                  {p.id !== current && p.exists && <Button icon={ArrowRightLeft} aria-label={`Switch to ${p.name}`} onClick={() => onSwitch(p.id)}>Switch to it</Button>}
                  {!p.exists && <Button icon={Wrench} aria-expanded={fixing === p.id} aria-label={`Fix the folder of ${p.name}`} onClick={() => setFixing(fixing === p.id ? null : p.id)}>Fix folder</Button>}
                  <Button tone="quiet" icon={Pencil} aria-label={`Edit ${p.name}`} title="Name, kind and other names" onClick={() => setEditing({ id: p.id, name: p.name, kind: p.kind, aliases: p.aliases, area: p.area ?? '' })} />
                  <Button tone="quiet" icon={Trash2} aria-label={`Remove ${p.name}`} title="Remove from this app" onClick={() => setRemoving(p.id)} />
                </>}
              >
                <div className="min-w-0 flex-1 px-3 py-1.5">
                  <span className="flex min-w-0 items-baseline gap-2"><ProjectMark id={p.id} /><Bidi className="display min-w-0 text-title font-medium break-words">{p.name}</Bidi>{p.sample && <SampleBadge />}{p.id === current && <span className="shrink-0 rounded-full bg-live-soft px-2 py-0.5 text-meta font-medium text-live">Current</span>}</span>
                  <div className="flex min-w-0 items-center gap-1 text-meta text-muted">
                    <span className="shrink-0">in</span>
                    <Bidi className="min-w-0 truncate font-mono">{parentOf(p.path)}</Bidi>
                    <span title={p.path}><CopyButton text={p.path} label={`Copy the full path of ${p.name}`} /></span>
                  </div>
                </div>
                {p.kind !== 'general' && <>
                  {p.git && <Field label="Branch" mono className="sm:w-36">{p.git.isRepository ? p.git.branch : 'not git'}</Field>}
                  {p.harness?.version && <Field label="Kit" className="sm:w-44">{kitWords(p.harness.version)}</Field>}
                  {p.harness && <Field label="Doctor" className="sm:w-28">{!p.report ? <span className="text-faint">not run</span>
                    : p.report.doctor === 'failed' ? <a href={`#/kit/${encodeURIComponent(p.id)}`} title="Open the Kit to see which check failed" className="underline-offset-2 hover:underline"><StateText look={lookOf(STATUS, 'failed')} /> <span className="text-note text-live">See why</span></a>
                      : <StateText look={lookOf(STATUS, p.report.doctor)} />}</Field>}
                </>}
              </Strip>
              {!p.exists && fixing === p.id && (
                <div className="rounded-panel border border-rule p-3">
                  <p className="mb-2 text-note text-muted">ERZA kept the project and its history. Point it at the folder it lives in now, or remove it with the bin button.</p>
                  <ProjectFolder projectId={p.id} name={p.name} path={p.path} onSaved={() => { setFixing(null); void onChanged(); }} onCancel={() => setFixing(null)} />
                </div>
              )}
              {removing === p.id && (
                <Notice tone="warn" title={`Remove ${p.name} from this app?`} action={<div className="flex gap-2"><Button tone="danger" onClick={() => void remove(p.id)}>Remove</Button><Button tone="quiet" onClick={() => setRemoving(null)}>Keep</Button></div>}>
                  Only removes it from ERZA. The folder and its files are not touched.
                </Notice>
              )}
            </div>
          );
        })}
      </Bay>
      ))}

      <Dialog open={editing !== null} title="Edit project" onClose={() => setEditing(null)}
        actions={<><Button tone="quiet" onClick={() => setEditing(null)}>Cancel</Button><Button tone="primary" icon={Save} disabled={!editing?.name.trim()} onClick={() => void save()}>Save</Button></>}>
        {editing && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (editing.name.trim()) void save(); }}>
            <label className="block text-meta font-medium text-faint">Name
              <input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} dir="auto" className={cx('bidi mt-0.5', INPUT)} />
            </label>
            <label className="block text-meta font-medium text-faint">Kind
              <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value as ProjectKind })} className={cx('mt-0.5', INPUT)}>
                <option value="software">Software: a code repository</option>
                <option value="general">General: research, planning or writing</option>
              </select>
            </label>
            <label className="block text-meta font-medium text-faint">Area
              <input value={editing.area} onChange={(e) => setEditing({ ...editing, area: e.target.value })} list="project-areas" dir="auto" placeholder="Such as a client or a line of business" className={cx('bidi mt-0.5', INPUT)} />
              <datalist id="project-areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
              <span className="mt-0.5 block font-normal text-faint">Projects are grouped by area once one has an area. Leave empty to keep it ungrouped.</span>
            </label>
            <ProjectAliases projectId={editing.id} aliases={editing.aliases} onChange={(aliases) => setEditing({ ...editing, aliases })} />
          </form>
        )}
      </Dialog>

      <OrphanWorktrees refresh={projects} />

      <section className="space-y-2">
        <h2 className="text-body font-semibold text-muted">Agents and tools on this computer</h2>
        {!health ? <div className="min-h-40 text-body text-faint" role="status">Checking…</div> : (
          <div className="overflow-hidden surface rounded-panel">
            <table className="w-full text-body">
              <thead className="text-left text-meta text-faint"><tr><th scope="col" className="px-3 py-1.5 font-medium">Tool</th><th scope="col" className="px-3 py-1.5 font-medium">State</th><th scope="col" className="px-3 py-1.5 font-medium">Version</th><th scope="col" className="hidden px-3 py-1.5 font-medium md:table-cell">Path</th></tr></thead>
              <tbody className="divide-y divide-rule border-t border-rule">
                {[...health.tools.map((t) => ({ ...t, fallback: null as string | null })), ...health.providers.map((p) => ({ ...p.tool, id: p.id, label: p.name, fallback: p.executable ?? p.bundled }))].map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-1.5 font-medium">{t.label}</td>
                    <td className="px-3 py-1.5"><StateText look={t.found && !t.error ? { ...STATUS.verified, label: 'Found' } : t.found ? { ...STATUS.warning, label: 'Broken' } : { ...STATUS['not-configured'], label: 'Not installed' }} /></td>
                    <td className="px-3 py-1.5 font-mono text-note [overflow-wrap:anywhere]">{t.version ? versionText(t.version) : t.error ?? '—'}</td>
                    <td className="hidden max-w-0 truncate px-3 py-1.5 font-mono text-meta text-muted md:table-cell" title={t.path ?? t.fallback ?? undefined}>{t.path ? <PathText path={t.path} className="text-meta" /> : t.fallback ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-note text-muted">Harness operations need PowerShell and Git; general projects need neither. Chats use your own sign-in for each agent; a chat that is not signed in says how to sign in.</p>
      </section>
    </div>
  );
}
