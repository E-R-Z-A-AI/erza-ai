import type { AgentSandboxMode, ProviderMode, RuntimeSandbox, SandboxStamp } from '../../../../contracts/api.ts';

export class SandboxRefusal extends Error {}

export type Verdict = { use: true; stamp: SandboxStamp } | { use: false; stamp: SandboxStamp };

const stamp = (mode: AgentSandboxMode, active: boolean, backend: RuntimeSandbox['backend'], note: string): SandboxStamp => ({ mode, active, backend, note });

// A mode that runs with no sandbox cannot start under required; one that never asks relies on the sandbox, so it cannot start without it.
export function gateMode(sandbox: AgentSandboxMode, mode: ProviderMode, runtime: string, available: boolean): void {
  if (sandbox === 'required' && mode.unsandboxed) throw new SandboxRefusal(`${mode.label} runs ${runtime} with no sandbox, and the agent sandbox is required (ACC_AGENT_SANDBOX=required). Choose another mode.`);
  if (mode.needsSandbox && (sandbox === 'off' || !available)) throw new SandboxRefusal(`${mode.label} never asks and relies on the sandbox, but ${sandbox === 'off' ? 'the agent sandbox is off (ACC_AGENT_SANDBOX=off)' : 'the sandbox is not available here'}. Choose a mode that asks.`);
}

export function decide(sandbox: AgentSandboxMode, runtime: string, found: RuntimeSandbox, mode: ProviderMode): Verdict {
  if (mode.unsandboxed) return { use: false, stamp: stamp(sandbox, false, null, `Not sandboxed: ${mode.label} runs ${runtime} with no sandbox, so a script it runs can read ERZA's keys and data.`) };
  if (sandbox === 'off') return { use: false, stamp: stamp(sandbox, false, null, 'Not sandboxed: the agent sandbox is off (ACC_AGENT_SANDBOX=off), so a script it runs can read ERZA\'s keys and data.') };
  if (found.available) return { use: true, stamp: stamp(sandbox, true, found.backend, 'Sandboxed: it can write only in this project and cannot read ERZA\'s data folder.') };
  if (sandbox === 'required') throw new SandboxRefusal(`${runtime} was not started: the agent sandbox is required (ACC_AGENT_SANDBOX=required) and it is not available here. ${found.reason}`);
  return { use: false, stamp: stamp(sandbox, false, null, `Not sandboxed: ${found.reason} The session runs as before, and a script it runs can read ERZA's keys and data.`) };
}
