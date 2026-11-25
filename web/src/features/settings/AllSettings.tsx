import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { SettingView } from '../../../../contracts/api.ts';
import { Filter } from '../../shared/ui.tsx';
import { CATEGORIES, categoryOf, OTHER } from './categories.ts';
import { listed as shownNow } from './developer.ts';
import { useDeveloperSettings } from './useDeveloperSettings.ts';
import { DeveloperToggle } from './DeveloperToggle.tsx';
import { SettingLine } from './SettingLine.tsx';
import type { SaveSetting } from './ValueEditor.tsx';

type Show = '' | 'changed' | 'restart' | 'locked';
const SHOW: { value: Show; label: string }[] = [
  { value: 'changed', label: 'Not at their default' },
  { value: 'restart', label: 'Take effect after restart' },
  { value: 'locked', label: 'Set in .env only' },
];
const KEEP: Record<Show, (s: SettingView) => boolean> = {
  '': () => true,
  changed: (s) => s.source !== 'default',
  restart: (s) => s.restart,
  locked: (s) => !s.editable,
};

// Hundreds of settings: grouped by what they control, each group folded until opened; the page's own search finds
// across all of them. A filter opens every group that still has a match.
export function AllSettings({ settings, save }: { settings: SettingView[]; save: (s: SettingView) => SaveSetting }) {
  const [show, setShow] = useState<Show>('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [developer, setDeveloper] = useDeveloperSettings();
  const visible = shownNow(settings, developer);
  const listed = visible.filter((s) => KEEP[show](s));
  const narrowed = show !== '';
  const groups = [...CATEGORIES, OTHER].map((c) => ({ c, rows: listed.filter((s) => categoryOf(s.key).id === c.id) })).filter((g) => g.rows.length);
  const toggle = (id: string, on: boolean) => setOpen((o) => { const n = new Set(o); if (on) n.add(id); else n.delete(id); return n; });

  return (
    <div className="space-y-4">
      <p className="max-w-[80ch] text-body text-muted">Every setting ERZA reads, by the name it has in .env. A value saved here wins over .env; Reset goes back to it.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Filter label="Show" value={show} onChange={(v) => setShow(v as Show)} options={SHOW} all="All settings" />
        <DeveloperToggle on={developer} onChange={setDeveloper} hidden={settings.length - visible.length} />
      </div>
      {!groups.length && <p className="rounded-panel border border-dashed border-rule-strong px-4 py-3 text-body text-muted">No setting matches.</p>}
      <div className="space-y-2">
        {groups.map(({ c, rows }) => (
          <details key={c.id} id={`settings-${c.id}`} open={narrowed || open.has(c.id)} onToggle={(e) => { if (!narrowed) toggle(c.id, e.currentTarget.open); }}
            className="group scroll-mt-6 surface rounded-panel shadow-card">
            <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-heading font-semibold text-ink select-none">
              <ChevronRight aria-hidden className="size-4 text-muted transition-transform group-open:rotate-90 rtl:-scale-x-100" />
              {c.label}<span className="text-body font-normal text-faint">{rows.length}</span>
            </summary>
            <div className="divide-y divide-rule border-t border-rule">
              {rows.map((s) => <SettingLine key={s.key} setting={s} onSave={save(s)} />)}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
