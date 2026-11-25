import { describe, expect, it } from 'vitest';
import { checkEffectiveMode } from '../../server/src/features/sessions/providers/codex-effective-mode.ts';

const asked = { approvalPolicy: 'on-request', sandbox: 'workspace-write' };

describe('checkEffectiveMode', () => {
  it('accepts echoed strings and the tagged sandbox object', () => {
    expect(checkEffectiveMode({ approvalPolicy: 'on-request', sandbox: 'workspace-write' }, asked)).toEqual({ problem: null, unverified: false });
    expect(checkEffectiveMode({ approvalPolicy: 'on-request', sandbox: { type: 'workspaceWrite' } }, asked).problem).toBeNull();
    expect(checkEffectiveMode({ approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } }, { approvalPolicy: 'never', sandbox: 'danger-full-access' }).problem).toBeNull();
  });

  it('names both sides of a difference', () => {
    const r = checkEffectiveMode({ approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } }, asked);
    expect(r.problem).toMatch(/running with approval policy "never".*asked for "on-request".*sandbox "danger-full-access".*asked for "workspace-write"/);
  });

  it('claims nothing when neither field is reported', () => {
    expect(checkEffectiveMode({ thread: { id: 't' } }, asked)).toEqual({ problem: null, unverified: true });
    expect(checkEffectiveMode({ thread: { id: 't' } }, asked, true)).toMatchObject({ problem: expect.stringContaining('stopped'), unverified: true });
  });
});
