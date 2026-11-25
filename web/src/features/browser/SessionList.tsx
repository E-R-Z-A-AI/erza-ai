import { Globe, Plus, Square } from 'lucide-react';
import { useState } from 'react';
import type { BrowserSessionsResponse, BrowserSessionView } from '../../../../contracts/browser.ts';
import { useResource } from '../../shared/useResource.ts';
import { toastError } from '../../shared/toast.tsx';
import { Bidi, Button, Details, EmptyState, INPUT, Notice, When, cx } from '../../shared/ui.tsx';
import type { BrowserProfilesResponse } from '../../../../contracts/browser.ts';
import { browserApi } from './api.ts';
import { profilesPath } from './savedApi.ts';
import { CONTROLLER_SHORT, ownerText } from './text.ts';

// The project's browsers: who uses each, who drives it, when it closes by itself; start one or close one.
export function SessionList({ data, projectId, sessionId, selected, onSelect, onChanged }: {
  data: BrowserSessionsResponse; projectId: string; sessionId?: string; selected: string | null;
  onSelect: (s: BrowserSessionView) => void; onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [profileId, setProfileId] = useState('');
  const profiles = useResource<BrowserProfilesResponse>(profilesPath(projectId)).data?.profiles ?? [];
  const open = data.sessions.filter((s) => s.status !== 'closed');
  const run = async (key: string, f: () => Promise<unknown>, failed: string) => {
    setBusy(key);
    try { await f(); onChanged(); } catch (e) { toastError(failed, e); } finally { setBusy(null); }
  };
  const start = () => run('start', async () => onSelect(await browserApi.start(projectId, profileId || undefined)), 'The browser did not start');
  const full = open.length >= data.max;
  return (
    <div className="space-y-2">
      {open.length === 0
        ? <EmptyState icon={Globe} title="No browser is open in this project.">An agent opens one when a task needs a web page. You can open one yourself to look or sign in.</EmptyState>
        : (
          <ul aria-label="Browsers in this project" className="space-y-1.5">
            {open.map((s) => {
              const tab = s.tabs.find((t) => t.active) ?? s.tabs[0];
              return (
                <li key={s.id} className={cx('flex flex-wrap items-center gap-2 rounded-box border px-3 py-2', s.id === selected ? 'border-live/50 bg-bubble-hi' : 'border-rule')}>
                  <button type="button" aria-current={s.id === selected ? 'true' : undefined} onClick={() => onSelect(s)} className="min-h-[44px] min-w-0 flex-[1_1_12rem] text-start">
                    <span className="block truncate text-body font-medium"><Bidi>{tab?.title || tab?.url || 'New tab'}</Bidi></span>
                    <span className="block text-meta text-muted">
                      {ownerText(s.owner, sessionId)} · {s.status === 'starting' ? 'Starting' : CONTROLLER_SHORT[s.controller]}{s.pending ? ' · Waiting for your answer' : ''} · closes by itself <When at={s.expiresAt} />
                    </span>
                  </button>
                  {s.mayControl && <Button tone="danger" icon={Square} busy={busy === s.id} disabled={busy !== null} onClick={() => void run(s.id, () => browserApi.close(s.id), 'The browser did not close')}
                    aria-label={`Close the browser on ${tab?.title || tab?.url || 'a new tab'}`} className="min-h-[44px]">Close</Button>}
                </li>
              );
            })}
          </ul>
        )}
      {profiles.length > 0 && (
        <label className="grid max-w-xs gap-1 text-note text-muted">Open with a saved profile
          <select className={INPUT} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            <option value="">None, a fresh browser</option>
            {profiles.map((p) => <option key={p.id} value={p.id} disabled={p.inUse}>{p.name}{p.inUse ? ' (in use)' : ''}</option>)}
          </select>
        </label>
      )}
      <Button icon={Plus} busy={busy === 'start'} disabled={busy !== null || full || Boolean(data.problem)} aria-describedby={data.problem ? 'browser-problem' : undefined}
        onClick={() => void start()} className="min-h-[44px] disabled:border-dashed disabled:opacity-70">Open a browser</Button>
      {data.problem && (
        <div id="browser-problem">
          <Notice tone="warn" title="No browser can start right now.">
            <p>{data.problem}</p>
            {data.problemDetail && <Details className="mt-2">{data.problemDetail}</Details>}
          </Notice>
        </div>
      )}
      {full && <p className="text-meta text-muted">{data.max} browsers are open in this project, the most one project may have at once. Close one to open another.</p>}
    </div>
  );
}
