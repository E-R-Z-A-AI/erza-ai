import type { ModelCategoryView, ProviderView } from '../../../../contracts/api.ts';
import { KeyRound } from 'lucide-react';
import { Bidi, Button } from '../../shared/ui.tsx';
import { OPEN_KEY_EVENT } from './ProviderRow.tsx';

const SEP = '\u0000';

// Which provider and model serve a service, and the models of every fitting provider to switch to in place.
export function RoleSource({ view, providers, busy, onSwitch }: { view: ModelCategoryView; providers: ProviderView[]; busy: boolean; onSwitch: (providerId: string, model: string) => void }) {
  const s = view.settings;
  const current = providers.find((p) => p.id === s.providerId);
  const fitting = providers.filter((p) => !p.implicit && view.protocols.includes(p.protocol)).map((p) => ({ ...p, models: p.models.filter((m) => !view.avoid.includes(m)) })).filter((p) => p.models.length);
  const from = current ? current.label : view.host ? `${view.host}, from ERZA's settings` : null;
  const value = s.providerId ? `${s.providerId}${SEP}${s.model}` : '';
  if (!from && !fitting.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-box border border-rule bg-sunk/50 px-3 py-2 sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 text-note text-muted">
        {from ? <>Served by <Bidi className="font-medium text-ink">{from}</Bidi>{s.model ? <> with <span className="font-mono text-ink">{s.model}</span></> : ''}</> : 'Not served yet: pick a model your providers listed.'}
      </p>
      {current && !current.implicit && current.key.kind === 'stored' && <Button tone="quiet" icon={KeyRound} onClick={() => window.dispatchEvent(new CustomEvent(OPEN_KEY_EVENT, { detail: current.id }))}>Its key</Button>}
      {fitting.length > 0 && (
        <label className="flex min-w-0 items-center gap-2 text-label font-medium text-faint">
          <span className="shrink-0">Switch to</span>
          <select className="h-8 min-w-0 max-w-[16rem] rounded-box border border-rule-strong bg-paper px-2 text-note text-ink" value={value} disabled={busy}
            onChange={(e) => { const [id, model] = e.target.value.split(SEP); if (id) onSwitch(id, model); }}>
            {!value && <option value="">Choose a model</option>}
            {value && !fitting.some((p) => p.id === s.providerId && p.models.includes(s.model)) && <option value={value}>{s.model || 'Its default'}</option>}
            {fitting.map((p) => (
              <optgroup key={p.id} label={p.label}>
                {p.models.map((m) => <option key={m} value={`${p.id}${SEP}${m}`}>{m}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
