import { Pencil, X } from 'lucide-react';
import { useState } from 'react';
import type { SettingView } from '../../../../contracts/api.ts';
import { Button } from '../../shared/ui.tsx';
import { plainText, shown } from './groups.ts';
import { LockedNote, ResetButton, SettingFacts } from './SettingRow.tsx';
import { ValueEditor, type SaveSetting } from './ValueEditor.tsx';

export const matches = (s: SettingView, words: string): boolean => !words || `${s.key} ${s.plain?.label ?? ''} ${s.description}`.toLowerCase().includes(words);

export function SettingLine({ setting: s, onSave }: { setting: SettingView; onSave: SaveSetting }) {
  const [editing, setEditing] = useState(false);
  const id = `all-${s.key}`;
  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <div className="font-mono text-note break-all text-ink">{s.key}</div>
          {s.plain && <div className="text-meta text-muted">{s.plain.label}</div>}
          {s.internal && <div className="text-meta text-faint">Developer setting</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {s.editable && (
            <Button tone="quiet" icon={editing ? X : Pencil} onClick={() => setEditing(!editing)} aria-expanded={editing} aria-controls={editing ? id : undefined}
              aria-label={`${editing ? 'Close' : 'Change'} ${s.key}`}>{editing ? 'Close' : 'Change'}</Button>
          )}
          <ResetButton setting={s} onSave={onSave} />
        </div>
      </div>
      <p className="max-w-[80ch] text-meta text-muted">{plainText(s.description)}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta">
        <span className="text-muted">Now: <span className="bidi font-medium text-ink" dir="auto">{shown(s)}</span></span>
        <span className="text-muted">Default: <span className="bidi text-ink" dir="auto">{shown(s, s.defaultValue)}</span></span>
        <SettingFacts setting={s} />
      </div>
      {!s.editable && s.locked && <LockedNote setting={s} />}
      {editing && <div className="pt-1"><ValueEditor setting={s} onSave={onSave} id={id} /></div>}
    </div>
  );
}
