import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { ProjectCardResponse } from '../../../../contracts/api.ts';
import { Bidi, INPUT, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const CHIP = 'inline-flex max-w-full items-center gap-1 rounded-full border border-rule bg-bubble px-2 py-0.5 text-note text-ink';

// Other names for a project, as the person says them. Suggestions come from the project's own files and are added only on a click.
export function ProjectAliases({ projectId, aliases, onChange }: { projectId: string; aliases: string[]; onChange: (next: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const card = useResource<ProjectCardResponse>(`/api/projects/${projectId}/card`).data?.card;
  const taken = new Set(aliases.map((a) => a.toLowerCase()));
  const suggestions = (card?.suggestedAliases ?? []).filter((s) => !taken.has(s.toLowerCase()));
  const add = (name: string) => { const n = name.trim(); if (n && !taken.has(n.toLowerCase())) onChange([...aliases, n]); };

  return (
    <fieldset className="space-y-1.5">
      <legend className="text-meta font-medium text-faint">Other names</legend>
      <ul aria-label="Other names" className="flex flex-wrap gap-1.5">
        {aliases.map((a) => (
          <li key={a} className={CHIP}><Bidi className="min-w-0 break-words">{a}</Bidi>
            <button type="button" aria-label={`Remove the name ${a}`} onClick={() => onChange(aliases.filter((x) => x !== a))} className="text-muted hover:text-ink"><X aria-hidden className="size-3" /></button>
          </li>
        ))}
        {aliases.length === 0 && <li className="text-note text-faint">None yet. Say a project by one of these names and ERZA knows which one you mean.</li>}
      </ul>
      <input value={typed} onChange={(e) => setTyped(e.target.value)} dir="auto" aria-label="Add another name" placeholder="Type a name and press Enter"
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(typed); setTyped(''); } }} className={cx('bidi', INPUT)} />
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-note text-muted">
          <span>Suggested:</span>
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className={cx(CHIP, 'hover:border-rule-strong')}><Plus aria-hidden className="size-3" /><Bidi>{s}</Bidi></button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
