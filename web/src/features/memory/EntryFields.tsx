import { Globe2, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { MEMORY_KINDS, type MemoryEntry, type MemoryKind, type ProjectListItem } from '../../../../contracts/api.ts';
import { Bidi, INPUT, ProjectMark, TEXTAREA, cx } from '../../shared/ui.tsx';
import { KIND_ICON, KIND_LABEL } from './model.ts';
import { TextCheck } from './TextCheck.tsx';

export interface Draft { text: string; kind: MemoryKind; why: string; alternative: string; everywhere: boolean }

export const draftOf = (e: Pick<MemoryEntry, 'text' | 'kind' | 'why' | 'alternative' | 'projectId'>): Draft => ({ text: e.text, kind: e.kind, why: e.why ?? '', alternative: e.alternative ?? '', everywhere: e.projectId === null });
// Why and the alternative belong to decisions; switching kind away from one drops them.
export const bodyOf = (d: Draft, project: ProjectListItem | null) => ({
  text: d.text, kind: d.kind, why: d.kind === 'decision' ? d.why : '', alternative: d.kind === 'decision' ? d.alternative : '',
  ...(project ? { projectId: d.everywhere ? null : project.id } : {}),
});

const CHIP = 'inline-flex h-8 items-center gap-1.5 rounded-box border px-2.5 text-body font-medium transition-colors';
const chip = (on: boolean) => cx(CHIP, on ? 'border-live/60 bg-live-soft text-ink' : 'border-rule-strong bg-paper text-muted hover:bg-raised hover:text-ink');

export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: LucideIcon }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)} className={chip(value === o.value)}>
          {o.icon && <o.icon aria-hidden className="size-4" />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function ScopeChoice({ everywhere, onChange, project }: { everywhere: boolean; onChange: (everywhere: boolean) => void; project: ProjectListItem | null }) {
  if (!project) return <span className="inline-flex items-center gap-1.5 text-meta text-muted"><Globe2 aria-hidden className="size-3.5" />Told in every project</span>;
  return (
    <Segmented label="Told to" value={everywhere ? 'all' : 'project'} onChange={(v) => onChange(v === 'all')}
      options={[{ value: 'all', label: 'Every project', icon: Globe2 }, { value: 'project', label: <ProjectMark id={project.id} name={<Bidi>{project.name}</Bidi>} /> }]} />
  );
}

// withText false: the text is typed in the caller's own field, as the compact add row does.
export function EntryFields({ draft, onChange, project, max, idPrefix, autoFocus, withText = true }: { draft: Draft; onChange: (d: Draft) => void; project: ProjectListItem | null; max: number; idPrefix: string; autoFocus?: boolean; withText?: boolean }) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <div className="space-y-3">
      <Segmented label="Kind" value={draft.kind} onChange={(kind) => set({ kind })} options={MEMORY_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k], icon: KIND_ICON[k] }))} />
      {withText && (
        <>
          <label className="block text-meta font-medium text-faint" htmlFor={`${idPrefix}-text`}>{draft.kind === 'decision' ? 'What was decided' : 'What to remember'}</label>
          <textarea id={`${idPrefix}-text`} autoFocus={autoFocus} value={draft.text} onChange={(e) => set({ text: e.target.value })} rows={2} dir="auto" maxLength={max} className={cx('-mt-2', TEXTAREA)}
            placeholder={draft.kind === 'decision' ? 'Keep the monthly plan instead of the yearly one.' : draft.kind === 'lesson' ? 'Run the migration on a copy first; the live one cannot be undone.' : draft.kind === 'preference' ? 'Answer in short paragraphs, Arabic when I write in Arabic.' : 'The office is in Amman; meetings are on Sundays.'} />
          <TextCheck text={draft.text} onClean={(text) => set({ text })} />
        </>
      )}
      {draft.kind === 'decision' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-meta font-medium text-faint">Why
            <input value={draft.why} onChange={(e) => set({ why: e.target.value })} dir="auto" maxLength={max} placeholder="Cash flow matters more this quarter." className={cx('bidi mt-1', INPUT)} />
          </label>
          <label className="block text-meta font-medium text-faint">Not chosen <span className="font-normal">(optional)</span>
            <input value={draft.alternative} onChange={(e) => set({ alternative: e.target.value })} dir="auto" maxLength={max} placeholder="The yearly plan, cheaper over twelve months." className={cx('bidi mt-1', INPUT)} />
          </label>
        </div>
      )}
      <ScopeChoice everywhere={draft.everywhere} onChange={(everywhere) => set({ everywhere })} project={project} />
    </div>
  );
}
