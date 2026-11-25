import { ArrowRight, X } from 'lucide-react';
import type { DashboardDrillResponse, DrillKind } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { sessionLook } from '../../shared/status.ts';
import { Bidi, Button, Notice, ProjectMark, StateText } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { money, span, compact } from '../../shared/charts/format.ts';
import { agentLabel } from './model.ts';

// What a click on a bar asks for; origin keeps the list beside the chart it came from.
export interface DrillAsk { origin: string; bucket: number; kind: DrillKind; from: string; to: string; title: string; status?: string; provider?: string; model?: string | null }

const WARNING = { 'failed-command': 'A command failed', unchecked: 'Changed and not checked' } as const;

export function drillPath(ask: DrillAsk, projectId: string | null): string {
  const q = new URLSearchParams({ kind: ask.kind, from: ask.from, to: ask.to, ...(projectId ? { projectId } : {}), ...(ask.status ? { status: ask.status } : {}), ...(ask.provider !== undefined ? { provider: ask.provider, model: ask.model ?? '' } : {}) });
  return `/api/dashboard/sessions?${q}`;
}

// The sessions behind one bar, each opening in its project's Sessions screen.
export function DrillList({ ask, projectId, names, onGo, onClose }: { ask: DrillAsk; projectId: string | null; names: (id: string) => string; onGo: (view: string, projectId?: string | null) => void; onClose: () => void }) {
  const { data, error, reload } = useResource<DashboardDrillResponse>(drillPath(ask, projectId));
  const open = (p: string, id: string) => { openSessionNext(p, id); onGo('sessions', p); };
  return (
    <section aria-label={`Chats: ${ask.title}`} className="mt-4 border-t border-rule pt-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 className="text-note font-semibold text-ink">{ask.title}{data && <span className="ms-2 font-normal text-faint">{data.total > data.rows.length ? `${data.rows.length} of ${data.total}` : data.total}</span>}</h4>
        <Button tone="quiet" icon={X} onClick={onClose} aria-label="Close the chat list" />
      </div>
      {error && <Notice tone="bad" title="Could not read these chats" onRetry={() => void reload()}>{error}</Notice>}
      {!data && !error && <p role="status" className="text-meta text-muted">Reading the chats…</p>}
      {data && data.rows.length === 0 && <p className="text-body text-muted">No chat matches this bar any more.</p>}
      {data && data.rows.length > 0 && (
        <ul className="divide-y divide-rule">
          {data.rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => open(r.projectId, r.id)} className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-box px-2 py-2 text-start transition-colors hover:bg-raised sm:grid-cols-[9.5rem_minmax(0,1fr)_auto]">
                <span className="text-meta max-sm:col-span-2"><StateText look={sessionLook(r.status)} /></span>
                <span className="min-w-0">
                  <Bidi className="block truncate text-body text-ink">{r.title || 'Untitled chat'}</Bidi>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta text-muted">
                    {!projectId && <ProjectMark id={r.projectId} name={<Bidi>{r.projectName}</Bidi>} />}
                    <span>{agentLabel(r.provider, r.model, names)}</span>
                    <span>{span(r.workMs)}</span>
                    {r.tokens !== null && <span>{compact(r.tokens)} tokens{r.cached ? `, ${compact(r.cached)} re-read from cache` : ''}</span>}
                    {r.costUsd !== null && <span>{money(r.costUsd)}</span>}
                    {r.warning && <span className="text-warn">{WARNING[r.warning]}</span>}
                  </span>
                </span>
                <ArrowRight aria-hidden className="size-4 text-faint group-hover:text-ink rtl:-scale-x-100" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
