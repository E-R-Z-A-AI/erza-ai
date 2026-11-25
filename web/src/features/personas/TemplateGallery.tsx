import { Plus } from 'lucide-react';
import type { PersonaPreset, PersonaPresetsResponse } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';

export function TemplateGallery({ onPick, title = 'Start from a role' }: { onPick: (t: PersonaPreset | null) => void; title?: string }) {
  const presets = useResource<PersonaPresetsResponse>('/api/persona-presets').data?.presets ?? [];
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="text-heading font-semibold text-ink">{title}</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
        {presets.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => onPick(t)} className="flex h-full w-full flex-col gap-1 rounded-panel bg-bubble px-4 py-3 text-start transition-colors hover:bg-bubble-hi">
              <span className="text-item font-semibold text-ink">{t.label}</span>
              <span className="text-note text-muted">{t.fields.identity.purpose}</span>
              <span className="mt-1 text-meta text-faint">{t.fields.limits.denies.length ? `May not: ${t.fields.limits.denies.join(', ')}` : 'No limits'}</span>
            </button>
          </li>
        ))}
        <li><button type="button" onClick={() => onPick(null)} className="flex h-full min-h-20 w-full items-center gap-2 rounded-panel bg-bubble px-4 py-3 text-start text-item text-muted transition-colors hover:bg-bubble-hi hover:text-ink"><Plus aria-hidden className="size-4" />Blank persona</button></li>
      </ul>
    </section>
  );
}
