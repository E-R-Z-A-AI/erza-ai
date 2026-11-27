import type { SandboxStamp } from '../../../../contracts/sandbox.ts';
import type { RunCeiling } from '../../../../contracts/api.ts';

export interface ContinueAs { unattended: boolean; ceiling: RunCeiling }

export function sandboxDrift(pinned: SandboxStamp | undefined, now: SandboxStamp | undefined): string | null {
  if (!pinned || (now ? pinned.active === now.active && pinned.backend === now.backend && pinned.mode === now.mode : !pinned.active)) return null;
  return 'the sandbox this session started in could not be reattached identically, so its conversation was not continued.';
}
