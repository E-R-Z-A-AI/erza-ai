import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import type { RuntimeSandbox, SandboxStatus } from '../../../../contracts/api.ts';
import { Button, Dialog } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

function SandboxLine({ runtimeId, unsandboxed, status }: { runtimeId: string; unsandboxed: boolean; status: SandboxStatus | null }) {
  if (!status) return null;
  const entry: unknown = status[runtimeId as keyof SandboxStatus];
  const found = typeof entry === 'object' && entry ? entry as RuntimeSandbox : null;
  if (!unsandboxed && status.mode !== 'off' && found?.available) {
    return <p className="flex items-start gap-2"><ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />It runs inside the agent sandbox: it can write only in this project and cannot read ERZA's data folder.</p>;
  }
  const why = unsandboxed ? 'This mode runs with no sandbox.' : status.mode === 'off' ? 'The agent sandbox is off.' : found?.reason ?? 'The agent sandbox does not cover this agent.';
  return <p className="flex items-start gap-2 font-medium text-bad"><ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" /><span>Not sandboxed. A script it runs can read ERZA's token and keys and act as you. {why}</span></p>;
}

export function DangerConfirm({ open, runtime, runtimeId = '', unsandboxed = false, mode, onCancel, onConfirm }: { open: boolean; runtime: string; runtimeId?: string; unsandboxed?: boolean; mode: string; onCancel: () => void; onConfirm: () => void }) {
  const status = useResource<SandboxStatus>(open ? '/api/sandbox' : null);
  return (
    <Dialog open={open} title="Send with permissions bypassed?" onClose={onCancel}
      actions={<><Button onClick={onCancel}>Cancel</Button><Button tone="danger" icon={ShieldOff} onClick={onConfirm}>Send anyway</Button></>}>
      <p>{runtime} in “{mode}” runs every tool without asking you first: it can change and delete files, run any command and reach the network.</p>
      <SandboxLine runtimeId={runtimeId} unsandboxed={unsandboxed} status={status.data ?? null} />
      <p>Use it only in a folder you can restore.</p>
    </Dialog>
  );
}
