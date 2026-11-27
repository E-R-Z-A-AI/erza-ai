import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { ModelCategory, ModelCategoryView, ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { Button, Panel } from '../../shared/ui.tsx';
import { ProviderForm } from './ProviderForm.tsx';
import { matchesProvider } from './modelsSearch.ts';
import { ProviderRow } from './ProviderRow.tsx';

// The one place API providers live: typed once here, then chosen by each model category and agent profile.
export function ProvidersSection({ data, words, categories, onChange, onUse }: {
  data: ProvidersResponse; words: string; categories: ModelCategoryView[]; onChange: (next: ProvidersResponse) => void; onUse: (category: ModelCategory, providerId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<ProviderView | 'new' | null>(null);
  const saved = (next: ProvidersResponse) => { setEditing(null); onChange(next); };
  const docsOf = (p: ProviderView) => data.presets.find((x) => x.baseUrl === p.baseUrl)?.docs ?? null;

  return (
    <div className="space-y-3">
      {editing && <ProviderForm key={editing === 'new' ? 'new' : editing.id} provider={editing === 'new' ? null : editing} presets={data.presets} onSaved={saved} onCancel={() => setEditing(null)} />}
      <Panel label="Model services" title="Model services" action={!editing && <Button icon={Plus} onClick={() => setEditing('new')}>Add model service</Button>}>
        <p className="border-b border-rule px-4 py-2.5 text-body text-muted">
          The AI services ERZA can call, typed once: where each one is, how its key is found, and whether requests leave this computer. The cards above and your agents choose from these.
        </p>
        {data.providers.length === 0
          ? <p className="px-4 py-4 text-body text-muted">None yet. Add one from a known service such as Ollama or OpenRouter, or type your own.</p>
          : <ul className="divide-y divide-rule">{data.providers.map((p) => <ProviderRow key={p.id} hidden={!matchesProvider(p, words)} provider={p} storedKeys={data.storedKeys} docs={docsOf(p)} categories={categories} onChange={onChange} onEdit={() => setEditing(p)} onUse={onUse} />)}</ul>}
      </Panel>
    </div>
  );
}
