import { FlaskConical, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { SampleState } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { clearResourceCache } from '../../shared/useResource.ts';
import { SampleBadge } from './SampleBadge.tsx';
import { useSample } from './useSample.ts';

// link: one quiet line offering it, for a screen that leads with something else.
// quiet: offered beside another main action, so its button does not compete with that one.
export function SampleControl({ onChanged, onAdded, quiet = false, link }: { onChanged: () => Promise<void>; onAdded?: (projectId: string) => void; quiet?: boolean; link?: string }) {
  const { state, reload } = useSample();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!state) return null;

  const run = async (call: () => Promise<SampleState>, then?: (s: SampleState) => void) => {
    setBusy(true);
    setError(null);
    try {
      const next = await call();
      clearResourceCache();
      await Promise.all([reload(), onChanged()]);
      then?.(next);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (link) {
    if (state.present) return null;
    return (
      <section aria-label="Sample project">
        <Button tone="quiet" icon={FlaskConical} busy={busy} className="-ms-2" title="A made-up project, clearly marked. Nothing is created until you add it, and you can remove it." onClick={() => void run(() => api<SampleState>('/api/sample', { method: 'POST', body: {} }))}>{link}</Button>
        {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      </section>
    );
  }

  return (
    <section aria-label="Sample project" className="space-y-2 rounded-box border border-rule p-3">
      <div className="flex flex-wrap items-center gap-3">
        <FlaskConical aria-hidden className="size-4 text-muted" />
        <div className="min-w-0 grow basis-60">
          <p className="m-0 flex flex-wrap items-center gap-x-2 text-body font-semibold">Sample project <SampleBadge /></p>
          <p className="m-0 text-note text-muted">{state.present
            ? 'A made-up cafe project with recorded chats, a board, a workflow and an Inbox note. No agent ran; none of it is yours. Remove it when you are done.'
            : 'Try ERZA before any agent is installed: a clearly marked, made-up project with recorded chats, a board, a workflow and an Inbox note. Nothing is created until you add it.'}</p>
        </div>
        {state.present
          ? <Button icon={Trash2} busy={busy} onClick={() => void run(() => api<SampleState>('/api/sample', { method: 'DELETE' }))}>Remove the sample project</Button>
          : <Button tone={quiet ? 'default' : 'primary'} icon={FlaskConical} busy={busy} onClick={() => void run(() => api<SampleState>('/api/sample', { method: 'POST', body: {} }), (s) => { if (s.projectId) onAdded?.(s.projectId); })}>Add the sample project</Button>}
      </div>
      {state.present && (
        <label className="flex items-center gap-2 text-note">
          <input type="checkbox" checked={state.countInTotals} disabled={busy} onChange={(e) => void run(() => api<SampleState>('/api/sample/totals', { method: 'PUT', body: { countInTotals: e.target.checked } }))} />
          Count the sample in cost totals and the dashboard
        </label>
      )}
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
    </section>
  );
}
