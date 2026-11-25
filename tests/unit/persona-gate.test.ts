import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor } from '../../contracts/api.ts';
import { personaMode, personaRefusal } from '../../server/src/features/sessions/persona-gate.ts';

const runtime = (modes: ProviderDescriptor['modes']): ProviderDescriptor => ({
  id: 'x', name: 'Codex', modes, defaultMode: modes[0].value,
  capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false },
} as ProviderDescriptor);

const codex = runtime([
  { value: 'read-only', asks: true, ownShell: true, label: 'Read-only sandbox', note: '' },
  { value: 'workspace-write', label: 'Workspace write sandbox', note: '' },
]);

describe('persona gate on a mode that runs commands itself', () => {
  it('refuses a persona that denies the shell, with the reason', () => {
    expect(personaRefusal(codex, ['shell'])).toContain('cannot be kept from the shell');
  });

  it('still allows a persona that denies only writing', () => {
    expect(personaRefusal(codex, ['write'])).toBeNull();
    expect(personaMode(codex, undefined, ['write'])).toBe('read-only');
  });

  it('keeps an asking mode without ownShell for a shell-denying persona', () => {
    const claude = runtime([{ value: 'default', asks: true, label: 'Ask', note: '' }, { value: 'auto', label: 'Auto', note: '' }]);
    expect(personaRefusal(claude, ['shell'])).toBeNull();
    expect(personaMode(claude, undefined, ['shell'])).toBe('default');
  });
});
