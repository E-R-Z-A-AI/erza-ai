import { ArrowRight, Pencil, ShieldCheck, Trash2 } from 'lucide-react';
import { roleLine, type PersonaDeniable, type PersonaListItem, type ProjectListItem } from '../../../../contracts/api.ts';
import { Bidi, Button, cx } from '../../shared/ui.tsx';
import { UseMenu } from './UseMenu.tsx';

const BADGE: Record<PersonaDeniable, string> = { write: 'No file changes', shell: 'No commands', network: 'No network', external: 'No outside tools' };

export function PersonaCard({ p, runsOn, next, project, projects, onGo, onEdit, onRemove }: {
  p: PersonaListItem; runsOn: string; next: string | null; project: ProjectListItem | null; projects: ProjectListItem[];
  onGo: (view: string, projectId?: string | null) => void; onEdit: () => void; onRemove: () => void;
}) {
  const role = roleLine(p.instructions);
  const over = p.budgetUsdPerMonth !== null && p.monthSpendUsd >= p.budgetUsdPerMonth;
  return (
    <article aria-label={p.name} className="grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
      <span aria-hidden className="grid size-10 place-items-center rounded-full bg-bubble-hi text-heading font-semibold text-ink">{[...p.name][0]?.toLocaleUpperCase()}</span>
      <div className="min-w-0 space-y-1.5">
        <h3 className="truncate text-heading font-semibold text-ink"><Bidi>{p.name}</Bidi></h3>
        {role ? <Bidi as="p" className="line-clamp-2 text-body text-muted">{role}</Bidi> : <p className="text-body text-faint">No role written yet.</p>}
      <p className="text-meta text-muted">Works in {p.placement?.projects == null ? 'every project' : `${p.placement.projects.length} ${p.placement.projects.length === 1 ? 'project' : 'projects'}`}</p>
      <p className="min-w-0 truncate text-meta text-muted">Runs on <Bidi className="text-ink">{runsOn}</Bidi>{next && <> · <ArrowRight aria-hidden className="inline size-3.5 align-text-bottom rtl:-scale-x-100" /> then <Bidi className="text-ink">{next}</Bidi></>}</p>
      <ul aria-label="Limits" className="flex flex-wrap gap-1.5">
        {p.denies.length === 0 && <li className="rounded-full bg-bubble px-2.5 text-label text-muted">No limits</li>}
        {p.denies.map((t) => <li key={t} className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 text-label font-medium text-warn"><ShieldCheck aria-hidden className="size-3" />{BADGE[t]}</li>)}
      </ul>
      {p.enforcedBy && <p className="text-meta text-muted">{p.enforcedBy === 'copy' ? 'Kept by a throwaway copy: it works on a copy of the project and what it writes there is discarded.' : 'Kept by approvals: it asks ERZA before acting.'}</p>}
      <p className="text-meta text-muted tabular-nums">
        <span className={cx(over && 'font-medium text-bad')}>${p.monthSpendUsd.toFixed(2)}{p.budgetUsdPerMonth !== null && ` of $${p.budgetUsdPerMonth}`}</span> this month · {p.sessions} {p.sessions === 1 ? 'run' : 'runs'}
      </p>
      </div>
      <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
        <UseMenu persona={p} project={project} projects={projects} onGo={onGo} />
        <span className="flex-1" />
        <Button tone="quiet" icon={Pencil} onClick={onEdit} aria-label={`Edit ${p.name}`} className="px-2" />
        <Button tone="quiet" icon={Trash2} onClick={onRemove} aria-label={`Remove ${p.name}`} className="px-2 hover:text-bad" />
      </div>
    </article>
  );
}
