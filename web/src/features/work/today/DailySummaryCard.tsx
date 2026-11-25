import { useState } from 'react';
import type { RitualSettings, RitualSettingsPatch } from '../../../../../contracts/rituals.ts';
import { Notice } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { ritualsApi, ritualsPath } from '../ritualsApi.ts';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function Check({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-note">
      <input type="checkbox" className="mt-0.5 size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-medium text-ink">{label}</span>{note && <span className="block text-muted">{note}</span>}</span>
    </label>
  );
}

export function DailySummaryCard({ projectId, rounds }: { projectId: string; rounds: boolean }) {
  const settings = useResource<RitualSettings>(ritualsPath(projectId));
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<RitualSettings | null>(null);
  const s = shown ?? settings.data;
  if (!s) return null;
  const save = async (patch: RitualSettingsPatch) => {
    setError(null);
    setShown({ digest: { ...s.digest, ...patch.digest }, review: { ...s.review, ...patch.review }, retro: { ...s.retro, ...patch.retro } });
    try { await ritualsApi.save(projectId, patch); await settings.reload(); } catch (e) { setError((e as Error).message); } finally { setShown(null); }
  };
  const report = s.review.enabled && s.retro.enabled;
  return (
    <aside aria-label="Daily summary" className="space-y-3 surface rounded-panel p-4">
      <h2 className="text-body font-semibold">Daily summary</h2>
      <p className="text-note text-muted">What you see here, written down once a day without asking a model. It reaches your Inbox only when something changed.</p>
      {error && <Notice tone="bad" title="That did not save">{error}</Notice>}
      <div className="space-y-2.5">
        <Check label="Send it to my Inbox each day" checked={s.digest.enabled} onChange={(v) => void save({ digest: { enabled: v } })} />
        <label className="flex flex-wrap items-center gap-2 text-note text-muted">
          <span>Time of day, in your time zone</span>
          <select aria-label="Time of day for the daily summary" className="h-9 rounded-full border border-field bg-bubble px-3 text-body text-ink" value={s.digest.hour} onChange={(e) => void save({ digest: { hour: Number(e.target.value) } })}>
            {HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </select>
        </label>
        <Check label="Also send it to the linked chat" note="Card titles and counts only. Approvals stay in ERZA." checked={s.digest.channels} onChange={(v) => void save({ digest: { channels: v } })} />
        {rounds && <Check label="Add a report when a round ends" checked={report} onChange={(v) => void save({ review: { enabled: v }, retro: { enabled: v } })} />}
      </div>
    </aside>
  );
}
