import type { ProviderDescriptor, ProviderMode } from '../../../../contracts/api.ts';

// Descriptors do not say which modes write; these known values change nothing, most restrictive first.
const READ_ONLY = ['plan', 'read-only'];

export const WRITING_SCHEDULE_NOTE = 'A scheduled run writes only through the executor: it needs ACC_EXECUTOR_UNATTENDED=1, ACC_EXECUTOR_SANDBOX=docker and a runtime the executor serves; otherwise only read-only modes are offered.';

export const writesIn = (mode: string): boolean => !READ_ONLY.includes(mode);

// writes: the executor would take this runtime's unattended runs, in a worktree and the container sandbox. Then its
// other modes are offered after the read-only ones; a dangerous one never is.
export function unattendedModes(d: ProviderDescriptor, writes = false): ProviderMode[] {
  const safe = d.modes.filter((m) => !m.dangerous);
  return [...READ_ONLY.flatMap((v) => safe.filter((m) => m.value === v)), ...(writes ? safe.filter((m) => writesIn(m.value)) : [])];
}

export function unattendedDefault(d: ProviderDescriptor): string | null {
  return unattendedModes(d)[0]?.value ?? null;
}
