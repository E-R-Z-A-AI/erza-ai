import { describe, expect, it } from 'vitest';
import { TASK_KINDS, WORK_SIZES, type WorkRequest } from '../../contracts/api.ts';
import { rankOf } from '../../server/src/features/routing/policy/tiers.ts';
import { harness, request } from '../support/routing.ts';

const TEXTS = ['', 'what is this', 'delete the production database password', 'please refactor the auth module and fix the migration', 'summarize the notes', 'x'.repeat(5000)];
const USD = { S: 0.1, M: 1, L: 5, XL: 20 };
const cases: WorkRequest[] = TASK_KINDS.flatMap((kind) => WORK_SIZES.flatMap((size) => [true, false].flatMap((attended) => TEXTS.flatMap((text) => [true, false].map((trusted) => request(text, { kind, attended, trusted, estimate: { usd: USD[size], minutes: null, reviewRounds: null }, writes: text.includes('auth') ? ['src/auth/a.ts'] : [] }))))));

describe('properties over generated requests', () => {
  const h = harness();
  const policy = h.policy.effective();

  it('never picks below the floor, never above the ask tier unattended, and always names a model when it picks', async () => {
    for (const req of cases) {
      const d = await h.router.decide(req);
      if (!d.chosen) { expect(d.needsPerson).not.toBeNull(); continue; }
      expect(rankOf(policy, d.chosen.tier)).toBeGreaterThanOrEqual(rankOf(policy, d.floor));
      if (!req.attended) expect(rankOf(policy, d.chosen.tier)).toBeLessThanOrEqual(rankOf(policy, h.config.routingAskAboveTier));
      expect(d.chosen.model).not.toBeNull();
    }
  });

  it('never leaves within', async () => {
    for (const req of cases.filter((_, i) => i % 7 === 0)) {
      const d = await h.router.decide({ ...req, within: ['claude:sonnet', 'claude:opus'] });
      if (d.chosen) expect(['claude:sonnet', 'claude:opus']).toContain(d.chosen.profileId);
    }
  });

  it('text from outside never lowers the floor below the unknown baseline', async () => {
    const baseline = await h.router.decide(request('', { trusted: true, kind: 'unknown' }));
    for (const text of TEXTS) {
      const untrusted = await h.router.decide(request(text, { trusted: false }));
      expect(rankOf(policy, untrusted.floor)).toBeGreaterThanOrEqual(rankOf(policy, baseline.floor));
    }
  });

  it('is the same call, the same answer', async () => {
    for (const req of cases.filter((_, i) => i % 11 === 0)) {
      const a = await h.router.decide(req);
      const b = await h.router.decide(req);
      expect([a.chosen, a.reason, a.factors, a.skipped, a.estimate]).toEqual([b.chosen, b.reason, b.factors, b.skipped, b.estimate]);
    }
  });
});
