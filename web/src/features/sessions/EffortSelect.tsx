import { useId } from 'react';
import type { EffortProfile, EffortSuggestion } from '../../../../contracts/api.ts';

// picked: null until the person chooses; '' is their choice of the runtime's own default. Until then the suggestion applies.
export const effortProfileToSend = (picked: string | null, suggestion: EffortSuggestion | null | undefined): string | undefined => (picked === null ? suggestion?.profile : picked) || undefined;

export function EffortSelect({ profiles, picked, suggestion, onChange }: {
  profiles: EffortProfile[]; picked: string | null; suggestion: EffortSuggestion | null | undefined; onChange: (id: string) => void;
}) {
  const id = useId();
  if (!profiles.length) return null;
  const current = effortProfileToSend(picked, suggestion) ?? '';
  const suggested = profiles.find((p) => p.id === suggestion?.profile);
  return (
    <>
      <label htmlFor={id} className="sr-only">Effort</label>
      <select id={id} value={current} onChange={(e) => onChange(e.target.value)} title={profiles.find((p) => p.id === current)?.purpose ?? 'The agent decides how hard to think'}
        className="h-8 rounded-full bg-transparent px-2.5 text-note text-muted transition-colors hover:bg-sunk hover:text-ink">
        <option value="">Effort</option>
        {profiles.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
      </select>
      {suggestion && suggested && <p role="status" className="basis-full px-1 text-meta text-muted">Suggested effort: <span className="font-semibold text-ink">{suggested.id}</span> because {suggestion.reason}.{picked !== null && picked !== suggested.id ? ' You chose another.' : ''}</p>}
    </>
  );
}
