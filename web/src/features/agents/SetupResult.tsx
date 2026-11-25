import { Check, MessageSquarePlus, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { AgentProbeResponse, AgentProfile, AgentProfileResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, StateCell } from '../../shared/ui.tsx';
import { PlaceLine } from './AgentRow.tsx';
import { agentLook } from './agentStatus.ts';
import { ToolTest } from './ToolTest.tsx';

// The end of every path: the agent as ERZA checked it, a tool test where a model is involved, and a chat to start.
export function SetupResult({ created, runtime, probe: first, onChat, onAnother, onDone }: {
  created: AgentProfileResponse; runtime: string; probe: AgentProbeResponse | null; onChat: (p: AgentProfile) => void; onAnother: () => void; onDone: () => void;
}) {
  const [profile, setProfile] = useState(created.profile);
  const [probe, setProbe] = useState(first);
  const [busy, setBusy] = useState(false);
  const d = created.definition;
  const check = async () => {
    setBusy(true);
    try { setProfile((await api<AgentProfileResponse>(`/api/agents/profiles/${encodeURIComponent(profile.id)}`)).profile); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-note text-muted">Saved as one of your agents.</p>
          <Bidi as="div" className="display text-title font-medium text-ink">{profile.label}</Bidi>
          <PlaceLine profile={profile} runtime={runtime} />
        </div>
        <StateCell look={agentLook(profile, { probe })} />
      </div>
      {!profile.available && (
        <div className="flex flex-wrap items-center gap-2">
          <Bidi as="p" className="min-w-0 flex-1 text-body text-ink">{profile.problem}</Bidi>
          <Button tone="quiet" icon={RefreshCw} busy={busy} onClick={() => void check()}>Check again</Button>
        </div>
      )}
      {d?.model && d.providerId && (
        <ToolTest body={{ providerId: d.providerId, model: d.model }} result={probe} onResult={setProbe} note="Test it: asks the model once to call a harmless tool, the way an agent works." />
      )}
      {d?.runtime === 'acp' && profile.available && <p className="text-note text-muted">ERZA found the program. Whether it speaks ACP shows the first time you chat with it.</p>}
      <div className="flex flex-wrap gap-2 border-t border-rule pt-4">
        <Button tone="primary" icon={MessageSquarePlus} disabled={!profile.available} onClick={() => onChat(profile)}>Start a chat with it</Button>
        <Button icon={Plus} onClick={onAnother}>Add another</Button>
        <Button tone="quiet" icon={Check} onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}
