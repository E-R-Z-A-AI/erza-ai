import { Ban, Box, CheckCircle2, KeyRound, MessageSquareWarning } from 'lucide-react';
import { useState } from 'react';
import type { SettingChangeResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Notice } from '../../shared/ui.tsx';
import type { ScreenProps } from './screen.ts';

// Setup only tightens: the one choice here puts more sessions in the box, never fewer.
export function SafetyScreen({ data, w }: Pick<ScreenProps, 'data' | 'w'>) {
  const [all, setAll] = useState(data.sandbox.everySession);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxed = data.sandbox.available;
  const statements = [
    { icon: MessageSquareWarning, text: w.safety.asks },
    { icon: Box, text: boxed ? w.safety.box : w.safety.noBox },
    { icon: KeyRound, text: w.safety.keys },
    { icon: Ban, text: w.safety.floor },
  ];
  const everySession = async () => {
    setBusy(true); setError(null);
    try { await api<SettingChangeResponse>('/api/settings/ACC_AGENT_SANDBOX_SCOPE', { method: 'PUT', body: { value: 'all' } }); setAll(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      <ul className="list-none divide-y divide-rule border-y border-rule p-0">
        {statements.map((s) => (
          <li key={s.text} className="flex items-center gap-4 py-3.5 text-read text-ink">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-bubble text-live"><s.icon className="size-[18px]" strokeWidth={1.8} /></span>
            <span className="min-w-0">{s.text}</span>
          </li>
        ))}
      </ul>
      {boxed && (all
        ? <p role="status" className="flex items-center gap-2 text-body font-medium text-ok"><CheckCircle2 aria-hidden className="size-4" />{w.safety.allOn}</p>
        : (
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-bubble px-4 py-3.5 transition-colors duration-(--dur-hover) hover:bg-bubble-hi has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus)">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-(--accent)" checked={false} disabled={busy} onChange={(e) => { if (e.target.checked) void everySession(); }} />
            <span><span className="block text-body font-medium text-ink">{w.safety.all}</span><span className="block text-note text-muted">{w.safety.allNote}</span></span>
          </label>
        ))}
      {error && <Notice tone="bad" title={w.failed}><span dir="auto">{error}</span></Notice>}
      <p className="text-note text-muted">{w.safety.loosen}</p>
    </div>
  );
}
