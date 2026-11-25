import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, TEXTAREA } from '../../shared/ui.tsx';
import { skillIdOf, type Draft } from './personaDraft.ts';

export function OwnSkills({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const own = draft.skills.own;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const set = (next: Draft['skills']['own']) => onChange({ ...draft, skills: { ...draft.skills, own: next } });
  const add = () => {
    if (!name.trim() || !body.trim()) return;
    set([...own, { id: skillIdOf(name, own.map((s) => s.id)), name: name.trim(), description: description.trim(), body: body.trim() }]);
    setName(''); setDescription(''); setBody('');
  };
  return (
    <div className="space-y-1.5">
      <p className="text-label font-medium text-faint">Skills it has written down for itself</p>
      {own.length > 0 && (
        <ul aria-label="Its own skills" className="space-y-1.5">
          {own.map((s) => (
            <li key={s.id} className="flex min-w-0 items-start gap-2 rounded-[14px] border border-rule p-2 text-note">
              <div className="min-w-0 flex-1"><Bidi as="p" className="font-medium break-words">{s.name}</Bidi>{s.description && <Bidi as="p" className="text-muted break-words">{s.description}</Bidi>}</div>
              <Button tone="quiet" icon={X} aria-label={`Remove ${s.name}`} onClick={() => set(own.filter((x) => x.id !== s.id))} />
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input className={`bidi ${INPUT}`} dir="auto" aria-label="Skill name" value={name} maxLength={settings.personaItemChars} onChange={(e) => setName(e.target.value)} placeholder="Name, such as Link check" />
        <input className={`bidi ${INPUT}`} dir="auto" aria-label="What it is for" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="When to use it" />
      </div>
      <textarea className={TEXTAREA} dir="auto" rows={3} aria-label="Skill instructions" value={body} onChange={(e) => setBody(e.target.value)} placeholder="The steps, as you would write them in a skill file" />
      <Button tone="quiet" icon={Plus} onClick={add} disabled={!name.trim() || !body.trim()}>Add skill</Button>
    </div>
  );
}
