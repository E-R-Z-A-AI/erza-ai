import { ArrowLeftRight, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import type { ProviderDescriptor, SessionRecord } from '../../../../contracts/api.ts';
import { ApiError, api } from '../../shared/api.ts';
import { Bidi, Button, Dialog, Notice } from '../../shared/ui.tsx';
import { RuntimeModeSelect, isDangerous, type RuntimeMode } from './RuntimeModeSelect.tsx';

const failure = (e: unknown) => {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 404) return 'This bridge cannot switch a chat to another agent yet.';
  return (e as Error).message;
};

// Starts a new session in another runtime that carries this conversation on; the message being typed goes with it.
export function HandoffAction({ sessionId, current, providers, prompt, onSwitched }: {
  sessionId: string; current: string; providers: ProviderDescriptor[]; prompt: string; onSwitched: (id: string) => void;
}) {
  const others = providers.filter((p) => p.id !== current);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<RuntimeMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (others.length === 0) return null;
  const target = others.find((p) => p.id === choice?.provider) ?? others[0];
  const mode = choice?.provider === target.id ? choice.mode : target.defaultMode;
  const dangerous = isDangerous(target, mode);

  const go = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ session: SessionRecord }>(`/api/sessions/${sessionId}/handoff`, { method: 'POST', body: { provider: target.id, mode, ...(prompt.trim() ? { prompt: prompt.trim() } : {}), ...(dangerous ? { confirmDangerous: true } : {}) } });
      setOpen(false);
      onSwitched(r.session.id);
    } catch (e) { setError(failure(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" onClick={() => { setError(null); setOpen(true); }}
        className="inline-flex h-8 items-center gap-1.5 rounded-box px-2 text-note text-muted transition-colors hover:bg-sunk hover:text-ink">
        <ArrowLeftRight aria-hidden className="size-4" />Switch to {others.length === 1 ? others[0].name : 'another agent'}
      </button>
      <Dialog open={open} title={`Continue in ${target.name}`} onClose={() => setOpen(false)}
        actions={<>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button tone={dangerous ? 'danger' : 'primary'} icon={dangerous ? ShieldOff : ArrowLeftRight} busy={busy} onClick={() => void go()}>
            {dangerous ? 'Switch with permissions bypassed' : 'Switch'}
          </Button>
        </>}>
        <p>A new chat starts in {target.name} from this conversation and opens here. This one stays as it is.</p>
        <div className="flex flex-wrap items-center gap-1.5"><RuntimeModeSelect providers={others} value={{ provider: target.id, mode }} onChange={setChoice} /></div>
        {target.modes.find((m) => m.value === mode)?.note && <p className="text-meta">{target.modes.find((m) => m.value === mode)?.note}</p>}
        {prompt.trim() ? <p className="text-meta">Your unsent message goes with it: <Bidi className="text-ink">“{prompt.trim().slice(0, 140)}{prompt.trim().length > 140 ? '…' : ''}”</Bidi></p> : <p className="text-meta">Type a message first to send it as the first request there.</p>}
        {dangerous && <p className="text-meta text-bad">{target.name} in this mode runs every tool without asking you first.</p>}
        {error && <Notice tone="bad" title="Not switched">{error}</Notice>}
      </Dialog>
    </>
  );
}
