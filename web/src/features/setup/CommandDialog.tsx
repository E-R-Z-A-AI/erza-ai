import { Play, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { SetupLaunchResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Dialog, Notice } from '../../shared/ui.tsx';
import type { SetupWords } from './words.ts';

export interface CommandAsk { id: string; title: string; command: string; route: string; elevates: boolean; kind: 'install' | 'signIn' | 'download' }

// The exact line is shown before anything runs; the server runs its own copy of it, never this text.
export function CommandDialog({ ask, w, onClose, onStarted }: { ask: CommandAsk | null; w: SetupWords; onClose: () => void; onStarted: (ask: CommandAsk) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { setError(null); onClose(); };
  const run = async () => {
    if (!ask) return;
    setBusy(true); setError(null);
    try { await api<SetupLaunchResponse>(ask.route, { method: 'POST' }); onStarted(ask); close(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={ask !== null} title={ask?.title ?? ''} onClose={close} wide={ask?.kind === 'download'}
      actions={<><Button tone="quiet" onClick={close}>{w.confirm.cancel}</Button><Button tone="primary" icon={Play} busy={busy} onClick={() => void run()}>{w.confirm.run}</Button></>}>
      {ask && (
        <>
          <p className="text-ink">{ask.kind === 'download' ? w.confirm.downloadIntro : w.confirm.body}</p>
          {ask.kind === 'download' ? (
            <dl className="divide-y divide-rule rounded-xl border border-rule bg-sunk px-4">
              {ask.command.split('\n').map((line, i) => (
                <div key={i} className="grid gap-0.5 py-2.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-3">
                  <dt className="text-caption text-faint">{w.confirm.parts[i]}</dt>
                  <dd dir="ltr" className="text-start font-mono text-meta text-ink [overflow-wrap:anywhere]">{line}</dd>
                </div>
              ))}
            </dl>
          ) : <pre dir="ltr" className="rounded-xl border border-rule bg-sunk px-4 py-3 text-start font-mono text-note leading-relaxed whitespace-pre-wrap text-ink [overflow-wrap:anywhere]"><code>{ask.command}</code></pre>}
          <p className="text-note">{ask.kind === 'signIn' ? w.confirm.signInBody : ask.kind === 'download' ? w.confirm.downloadBody : w.confirm.source}</p>
          {busy && ask.kind === 'download' && <p role="status" className="text-live">{w.confirm.downloading}</p>}
          {ask.elevates && <p className="flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-note text-ink"><ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />{w.confirm.elevates}</p>}
          {error && <Notice tone="bad" title={w.failed}><span dir="auto">{error}</span></Notice>}
        </>
      )}
    </Dialog>
  );
}
