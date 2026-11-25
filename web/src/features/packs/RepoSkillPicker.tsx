import type { FoundSkill } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import { Bidi, Button } from '../../shared/ui.tsx';

export function RepoSkillPicker({ skills, picked, onChange }: { skills: FoundSkill[]; picked: string[]; onChange: (paths: string[]) => void }) {
  const toggle = (p: string) => onChange(picked.includes(p) ? picked.filter((x) => x !== p) : [...picked, p]);
  return (
    <fieldset className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="text-body font-medium">{picked.length} of {plural(skills.length, 'skill')} picked</legend>
        <div className="flex gap-1">
          <Button tone="quiet" onClick={() => onChange(skills.filter((s) => !s.quarantined).map((s) => s.path))}>Pick all</Button>
          <Button tone="quiet" onClick={() => onChange([])}>Pick none</Button>
        </div>
      </div>
      <ul className="max-h-[26rem] divide-y divide-rule overflow-auto rounded-box border border-rule">
        {skills.map((s) => (
          <li key={s.path}>
            <label className="flex cursor-pointer gap-3 px-3 py-2.5 transition-colors hover:bg-raised">
              <input type="checkbox" className="mt-1 size-4 shrink-0" checked={picked.includes(s.path)} disabled={!!s.quarantined} onChange={() => toggle(s.path)} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <Bidi className="block font-medium">{s.name}</Bidi>
                <Bidi as="p" className="line-clamp-2 text-note font-normal text-muted">{s.description || 'No description.'}</Bidi>
                <div className="flex flex-wrap gap-x-3 text-meta text-faint">
                  <code className="break-all">{s.path}</code>
                  <span className={s.license === 'not stated' ? 'text-warn' : undefined}>Licence {s.license}</span>
                  {s.quarantined && <span className="text-warn">Quarantined: {s.quarantined}</span>}
                </div>
              </div>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
