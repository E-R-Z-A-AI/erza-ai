import { useMemo, useState } from 'react';
import type { TemplateCategory, WorkflowResponse, WorkflowTemplateInfo, WorkflowTemplatesResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { Button, Dialog, Notice, Pending, Tabs } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { LoopBuilder } from './LoopBuilder.tsx';
import { SdlcBuilder } from './SdlcBuilder.tsx';
import { TeamBuilder } from './TeamBuilder.tsx';

const CATEGORY: Record<TemplateCategory, string> = {
  'business-ops': 'Business', 'software-delivery': 'Software', 'content-research': 'Content and research', 'ops-monitoring': 'Monitoring', 'persona-team': 'Persona teams',
};
const titled = (id: string) => CATEGORY[id as TemplateCategory] ?? id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');

export function TemplateGallery({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (workflowId: string) => void }) {
  const list = useResource<WorkflowTemplatesResponse>(open ? '/api/workflow-templates' : null);
  const [category, setCategory] = useState('all');
  const [using, setUsing] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [team, setTeam] = useState<(WorkflowTemplateInfo & { team: NonNullable<WorkflowTemplateInfo['team']> }) | null>(null);
  const [loop, setLoop] = useState<WorkflowTemplateInfo | null>(null);
  const [sdlc, setSdlc] = useState<WorkflowTemplateInfo | null>(null);
  const all = list.data?.templates ?? [];
  const categories = useMemo(() => [...new Set(all.map((t) => t.category))], [all]);
  const shown = all.filter((t) => category === 'all' || t.category === category);

  const close = () => { setTeam(null); setLoop(null); setSdlc(null); onClose(); };
  const use = async (t: WorkflowTemplateInfo) => {
    if (t.team) { setTeam({ ...t, team: t.team }); return; }
    if (t.loop) { setLoop(t); return; }
    if (t.sdlc) { setSdlc(t); return; }
    setUsing(t.id); setFailure(null);
    try { onCreated((await api<WorkflowResponse>(`/api/workflow-templates/${encodeURIComponent(t.id)}/use`, { method: 'POST', body: {} })).workflow.id); } catch (e) { setFailure((e as Error).message); } finally { setUsing(null); }
  };

  return (
    <Dialog open={open} wide title={team?.title ?? loop?.title ?? sdlc?.title ?? 'Start from a template'} onClose={close} actions={<Button onClick={close}>Close</Button>}>
      {!team && !loop && !sdlc && <p className="text-body text-ink">A template opens as your own draft. Change anything, then publish it when it is ready.</p>}
      {sdlc ? <SdlcBuilder template={sdlc} onCancel={() => setSdlc(null)} onCreated={(id) => { setSdlc(null); onCreated(id); }} /> : loop ? <LoopBuilder template={loop} onCancel={() => setLoop(null)} onCreated={(id) => { setLoop(null); onCreated(id); }} /> : team ? <TeamBuilder template={team} onCancel={() => setTeam(null)} onCreated={(id) => { setTeam(null); onCreated(id); }} /> : !list.data ? <Pending error={list.error} failed="Templates did not load" onRetry={() => void list.reload()} label="Loading templates…" shape="rows" rows={3} /> : (
        <div className="space-y-3">
          <Tabs label="Template category" value={category} onChange={setCategory} tabs={[{ value: 'all', label: 'All', count: all.length }, ...categories.map((c) => ({ value: c, label: titled(c), count: all.filter((t) => t.category === c).length }))]} wrap />
          {failure && <Notice tone="bad" title="No draft made">{failure}</Notice>}
          <ul className="max-h-[50dvh] divide-y divide-rule overflow-y-auto">
            {shown.map((t) => (
              <li key={t.id} data-template={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1 basis-60">
                  <div className="text-body font-medium text-ink">{t.title}</div>
                  <div className="text-note text-muted">{t.summary}</div>
                  <div className="mt-0.5 text-note text-faint">{t.loop ? 'a project and 3 personas you choose' : t.sdlc ? 'a project and 2 personas you choose' : t.team ? `${t.team.minPersonas === t.team.maxPersonas ? t.team.minPersonas : `${t.team.minPersonas} or more`} personas you choose` : `${t.steps} steps`}{t.needs.length ? ` · needs ${t.needs.join(', ')}` : ''}</div>
                </div>
                <Button busy={using === t.id} disabled={using !== null} onClick={() => void use(t)} aria-label={`Use the ${t.title} template`}>Use</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
