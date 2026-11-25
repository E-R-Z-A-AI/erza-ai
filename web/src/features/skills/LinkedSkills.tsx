import type { SkillLinks } from '../../../../contracts/api.ts';
import { Bidi } from '../../shared/ui.tsx';

function Row({ title, skills, onOpen }: { title: string; skills: SkillLinks['references']; onOpen: (id: string) => void }) {
  if (skills.length === 0) return null;
  return (
    <div>
      <h4 className="text-note text-muted">{title}</h4>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-note">
        {skills.map((s) => <li key={s.id}><button type="button" className="text-live hover:underline" onClick={() => onOpen(s.id)}><Bidi>{s.name}</Bidi></button></li>)}
      </ul>
    </div>
  );
}

export function LinkedSkills({ links, onOpen }: { links: SkillLinks | undefined; onOpen: (id: string) => void }) {
  if (!links || (links.references.length === 0 && links.referencedBy.length === 0)) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="text-body font-semibold text-muted">Linked skills</h3>
      <Row title="This skill names" skills={links.references} onOpen={onOpen} />
      <Row title="Named by" skills={links.referencedBy} onOpen={onOpen} />
      <p className="text-note text-faint">Read from the skills' own files.</p>
    </section>
  );
}
