import { describe, expect, it } from 'vitest';
import type { RoutingDecision, RoutingSkip } from '../../contracts/api.ts';
import { choice, harness, request } from '../support/routing.ts';

const PICK_LINE = '../../web/src/features/routing/PickLine.tsx';
const { skipLines, readLine } = (await import(PICK_LINE)) as { skipLines: (s: RoutingSkip[]) => string[]; readLine: (d: RoutingDecision) => string };

const skip = (label: string, code: string, reason = 'r'): RoutingSkip => ({ profileId: label, label, code, reason });

describe('Why is short and names the real signals', () => {
  it('the reason is one short line without the word lists, and keeps any rule that moved the tier', async () => {
    const d = await harness().router.decide(request('fix the login bug', { kind: 'change' }));
    expect(d.reason).toBe('This reads as change work of size S, so it needs standard.');
    const raised = await harness().router.decide(request('update it', { kind: 'change', writes: ['src/auth/session.ts'] }));
    expect(raised.reason).toMatch(/^This reads as change work of size S, critical, so it needs strong\. .+/);
  });

  it('says why nothing fits when no agent is found', async () => {
    const h = harness([choice('claude:haiku', 'claude', 'claude-haiku-5-5')]);
    expect((await h.router.decide(request('x', { kind: 'plan' }))).reason).toContain('No model fits it.');
  });

  it('the pointer file count sizes the work when the text is short', async () => {
    const d = await harness().router.decide(request('fix it', { kind: 'change', files: 7 }));
    expect(d.read).toMatchObject({ size: 'L', sizeWhy: 'it involves 7 files' });
  });

  it('reads the kind and why, size and from what, domain and risk words in one line', () => {
    const d = { read: { kind: 'change', kindWhy: 'it says "fix"', size: 'M', sizeWhy: 'it involves 3 files', domain: 'code', critical: true, risk: [{ flag: 'secrets', word: 'token' }], decidedBy: 'rules' } } as RoutingDecision;
    expect(readLine(d)).toBe('Read: change work (it says "fix"); size M (it involves 3 files); domain code; critical, it says "token".');
  });

  it('groups skipped agents by reason, one line each, keeping per-agent reasons only where they differ', () => {
    const lines = skipLines([skip('A', 'unrated'), skip('B', 'unrated'), skip('C', 'below-floor'), skip('D', 'state', 'usage limit reached'), skip('E', 'no-model')]);
    expect(lines).toEqual(['No tier, so only when you pick it: A, B.', 'Below the floor: C.', 'Not ready: D (usage limit reached).']);
  });
});
