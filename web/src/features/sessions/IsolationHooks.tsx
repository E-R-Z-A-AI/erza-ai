import { ShieldAlert, ShieldOff, Wand2 } from 'lucide-react';
import { useState } from 'react';
import type { BlockedHook, IsolationCheck } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Dialog } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

function HookRow({ hook, onConverted }: { hook: BlockedHook; onConverted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const convert = async () => {
    setBusy(true); setError(null);
    try { await api('/api/sandbox/hooks/convert', { method: 'POST', body: { ref: hook.ref } }); onConverted(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); setConfirming(false); }
  };
  return (
    <li className="flex flex-col gap-1.5 rounded-box border border-rule px-3 py-2">
      <p className="text-note text-muted"><span className="font-medium text-ink">{hook.event}</span> · {hook.source === 'user' ? 'your user settings' : 'this project'} · <span className="break-all">{hook.file}</span></p>
      <code className="block overflow-x-auto rounded-box bg-sunk px-2 py-1 text-meta whitespace-pre">{hook.command}</code>
      <p className="text-note">{hook.reason}</p>
      {hook.powershell && (
        <div className="flex flex-col gap-1.5">
          <p className="text-note text-muted">PowerShell version, which runs inside the sandbox:</p>
          <code className="block overflow-x-auto rounded-box bg-sunk px-2 py-1 text-meta whitespace-pre">{hook.powershell}</code>
          {confirming
            ? <div className="flex flex-wrap items-center gap-2"><span className="text-note">ERZA rewrites this hook in your user settings.</span><Button size="md" icon={Wand2} busy={busy} onClick={() => void convert()}>Change it</Button><Button tone="quiet" onClick={() => setConfirming(false)}>Keep it</Button></div>
            : <div><Button icon={Wand2} onClick={() => setConfirming(true)}>Convert to PowerShell</Button></div>}
        </div>
      )}
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
    </li>
  );
}

// Shown when a start was refused because hooks cannot run inside the sandbox.
export function IsolationHooks({ projectId, agent, mode, onCancel, onStart }: { projectId: string; agent: string; mode: string; onCancel: () => void; onStart: (withoutIsolation: boolean) => void }) {
  const check = useResource<IsolationCheck>(`/api/projects/${projectId}/session-isolation?profileId=${encodeURIComponent(agent)}&mode=${encodeURIComponent(mode)}`);
  const hooks = check.data?.hooks ?? null;
  const cleared = hooks !== null && hooks.length === 0;
  return (
    <Dialog open wide title={cleared ? 'Your hooks now run inside the sandbox' : 'Some hooks cannot run inside the sandbox'} onClose={onCancel}
      actions={cleared
        ? <><Button onClick={onCancel}>Cancel</Button><Button tone="primary" onClick={() => onStart(false)}>Send sandboxed</Button></>
        : <><Button onClick={onCancel}>Cancel</Button><Button tone="danger" icon={ShieldOff} disabled={!hooks} onClick={() => onStart(true)}>Run this chat without the sandbox</Button></>}>
      {!cleared && <p className="flex items-start gap-2"><ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" /><span>This chat would run sandboxed, and every turn would stop when one of these hooks fails. Windows isolation cannot start Git Bash.</span></p>}
      {check.error && <p role="alert" className="text-bad">{check.error}</p>}
      {hooks && hooks.length > 0 && <ul aria-label="Hooks that cannot run inside the sandbox" className="flex flex-col gap-2">{hooks.map((h) => <HookRow key={`${h.file}:${h.ref}`} hook={h} onConverted={() => void check.reload()} />)}</ul>}
      {!cleared && <p className="text-note text-muted">Without the sandbox, a script this chat runs can read ERZA's keys and data. The choice covers this chat only; it is shown on the chat and written to Activity.</p>}
    </Dialog>
  );
}
