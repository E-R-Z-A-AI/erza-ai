import { useMemo, useState } from 'react';
import type { ConnectionsResponse } from '../../../../contracts/connections.ts';
import { api } from '../../shared/api.ts';
import { Bay, Filter, Notice, SearchInput, Strip, StateCell, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { BrandMark } from '../../shared/BrandMark.tsx';
import { ImportService } from './ImportService.tsx';
import { ServiceDetail } from './ServiceDetail.tsx';
import { categoryLabel, serviceLook } from './look.ts';

export function ServicesPanel({ initial = null }: { initial?: string | null }) {
  const { data, error, reload } = useResource<ConnectionsResponse>('/api/connections');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState<string | null>(initial);
  const services = data?.services ?? null;
  const current = services?.find((s) => s.id === selected) ?? null;

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (services ?? []).filter((s) => (!category || s.category === category) && words.every((w) => `${s.name} ${s.summary ?? ''} ${s.category}`.toLowerCase().includes(w)));
  }, [services, query, category]);
  const categories = [...new Set((services ?? []).map((s) => s.category))].sort().map((c) => ({ value: c, label: categoryLabel(c) }));
  const accountsOf = (id: string) => (data?.connections ?? []).filter((c) => c.service === id);

  return (
    <div className={cx('grid gap-5', current && 'xl:grid-cols-[minmax(0,1fr)_var(--panel-w)]')}>
      <div className="min-w-0 space-y-5">
        {error && <Notice tone="bad" title="Could not load services" onRetry={() => void reload()}>{error}</Notice>}
        <p className="text-note text-muted">Workflows use these to act in a service without an agent: send an email, post to a channel, open an issue, or start when something arrives. Tokens stay in ERZA's vault and never appear in a workflow, a run or an export.</p>
        <div className="flex flex-wrap items-end gap-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Find a service" label="Find a service" />
          <Filter label="Category" value={category} onChange={setCategory} options={categories} />
        </div>
        <Bay title="Services" count={shown.length} empty={services ? 'No service matches. Import one from its OpenAPI description below.' : <span className="block min-h-72">Reading services…</span>}>
          {shown.map((s) => {
            const mine = accountsOf(s.id);
            return (
              <Strip key={s.id} selected={s.id === selected} onSelect={() => setSelected(s.id === selected ? null : s.id)} label={`Service ${s.name}`} state={<StateCell look={serviceLook(mine)} size="sm" />}>
                <BrandMark brand={s.brand} name={s.name} className="ms-3" />
                <div className="min-w-0 flex-1 px-3 py-1.5">
                  <div className="text-body font-semibold">{s.name} <span className="text-meta font-normal text-faint">{categoryLabel(s.category)}</span></div>
                  <div className="text-meta text-muted">{s.summary ?? `${s.actions.length} actions`}</div>
                  <div className="text-meta text-faint">{s.actions.length} action{s.actions.length === 1 ? '' : 's'}{s.triggers.length ? ` · ${s.triggers.length} trigger${s.triggers.length === 1 ? '' : 's'}` : ''}{mine.length > 1 ? ` · ${mine.length} accounts` : ''}</div>
                </div>
              </Strip>
            );
          })}
        </Bay>
        <ImportService onSaved={async (id) => { await reload(); setSelected(id); }} />
      </div>
      {current && (
        <ServiceDetail key={current.id} service={current} accounts={accountsOf(current.id)} redirectUri={data!.redirectUri} onClose={() => setSelected(null)} onChanged={async () => { await reload(); }}
          onRemoved={async () => { setSelected(null); await reload(); }} remove={current.imported ? () => api(`/api/connections/services/${current.id}`, { method: 'DELETE' }) : undefined} />
      )}
    </div>
  );
}
