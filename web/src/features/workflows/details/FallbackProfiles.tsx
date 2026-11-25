import { Plus, X } from 'lucide-react';
import { Button } from '../../../shared/ui.tsx';
import { profileName } from '../../../shared/words.ts';
import { SELECT } from './issues.tsx';

interface Choice { value: string; label: string; disabled?: boolean }

// Models tried in turn only when a provider fails; each still passes the policy check on its own.
export function FallbackProfiles({ id, value, profiles, readOnly, onChange }: { id: string; value: string[] | undefined; profiles: Choice[] | null; readOnly: boolean; onChange: (next: string[] | undefined) => void }) {
  const list = value ?? [];
  const set = (next: string[]) => onChange(next.length ? next : undefined);
  return (
    <div className="space-y-2" id={id}>
      {list.map((p, i) => (
        <div key={i} className="flex gap-2">
          <select aria-label={`Fallback model ${i + 1}`} className={SELECT} disabled={readOnly || !profiles} value={p} onChange={(e) => set(list.map((x, j) => (j === i ? e.target.value : x)))}>
            {profiles?.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
            {!profiles?.some((o) => o.value === p) && <option value={p}>{profileName(p)}</option>}
          </select>
          {!readOnly && <Button tone="quiet" aria-label={`Remove fallback model ${i + 1}`} onClick={() => set(list.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
        </div>
      ))}
      {!readOnly && profiles && profiles.length > 0 && <Button icon={Plus} onClick={() => set([...list, profiles.find((o) => !o.disabled)?.value ?? profiles[0].value])}>Add a fallback model</Button>}
    </div>
  );
}
