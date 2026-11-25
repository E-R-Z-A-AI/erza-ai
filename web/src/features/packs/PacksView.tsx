import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { PacksResponse } from '../../../../contracts/api.ts';
import { Button, Notice, PageHeader, Pending, Tabs } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { AddPack } from './AddPack.tsx';
import { OverlapList } from './OverlapList.tsx';
import { PackCard } from './PackCard.tsx';
import { PluginList } from './PluginList.tsx';

type Tab = 'packs' | 'plugins' | 'overlaps';

const PURPOSE: Record<Tab, string> = {
  packs: 'Ready-made sets of skills, and the ones you made. Add downloads a pack so you can read it first; nothing is added or run until you confirm.',
  plugins: 'What the plugins already installed in Claude Code bring with them.',
  overlaps: 'Skills that look like copies of each other, so you can tidy up.',
};

export function PacksView() {
  const [tab, setTab] = useState<Tab>('packs');
  const [adding, setAdding] = useState(false);
  const packs = useResource<PacksResponse>('/api/packs');
  return (
    <div className="space-y-5">
      <PageHeader title="Packs"
        sub="A pack is a ready set of skills from a trusted source, at a fixed version. Nothing runs until you add it, and nothing turns on by itself."
        actions={!adding && <Button tone="primary" icon={Plus} onClick={() => { setTab('packs'); setAdding(true); }}>Add a pack</Button>} />
      {adding && <AddPack onClose={() => { setAdding(false); void packs.reload(); }} onChanged={packs.reload} />}
      <Tabs label="Pack sections" value={tab} onChange={setTab} tabs={[
        { value: 'packs', label: 'Packs', count: packs.data?.packs.length },
        { value: 'plugins', label: 'Plugins' },
        { value: 'overlaps', label: 'Overlaps' },
      ]} />
      <p className="text-body text-muted">{PURPOSE[tab]}</p>
      {tab === 'packs' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {!packs.data && <div className="lg:col-span-2"><Pending error={packs.error} failed="Packs did not load" onRetry={() => void packs.reload()} label="Reading packs…" rows={2} /></div>}
          {packs.data && packs.error && <div className="lg:col-span-2"><Notice tone="warn" title="Could not refresh" onRetry={() => void packs.reload()}>{packs.error}</Notice></div>}
          {packs.data?.packs.map((p) => <PackCard key={p.id} pack={p} onChanged={packs.reload} />)}
        </div>
      )}
      {tab === 'plugins' && <PluginList />}
      {tab === 'overlaps' && <OverlapList />}
    </div>
  );
}
