import { describe, expect, it } from 'vitest';
import type { RoutingDecision } from '../../contracts/api.ts';
import { loadCatalog, lookupEntry, priceOf } from '../../server/src/features/models/catalog.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { tempDir } from '../support/fixture.ts';
import { choice, harness, READY, request } from '../support/routing.ts';

const PICK_LINE = '../../web/src/features/routing/PickLine.tsx';
const { costText, shortCost } = (await import(PICK_LINE)) as { costText: (d: RoutingDecision) => string; shortCost: (d: RoutingDecision) => string };

const entries = loadCatalog(loadConfig({ ACC_DATA_DIR: tempDir('catalog') })).entries;
const LIMITED = { kind: 'limited' as const, detail: 'Usage limit reached; it resets tomorrow.', until: null };

describe('a short name a runtime reports finds its catalog entry', () => {
  it('resolves the alias to the current entry, with or without a context suffix', () => {
    expect(lookupEntry(entries, 'opus')?.id).toBe('claude-opus-5-5');
    expect(lookupEntry(entries, 'sonnet[1m]')?.id).toBe('claude-sonnet-5-5');
    expect(lookupEntry(entries, 'claude-opus-4-6')?.id).toBe('claude-opus-4-6');
    expect(lookupEntry(entries, 'claude-haiku-4-5-20251001')?.id).toBe('claude-haiku-4-5');
    expect(lookupEntry(entries, 'nothing-like-it')).toBeNull();
    expect(priceOf(entries, 'sonnet')).toEqual(priceOf(entries, 'claude-sonnet-5-5'));
  });

  it('rates the plan models Claude Code lists by alias, so they are no longer skipped as unrated', async () => {
    const h = harness([choice('claude', 'claude', null), choice('claude:sonnet', 'claude', 'sonnet'), choice('claude:opus', 'claude', 'opus')]);
    const d = await h.router.decide(request('fix the parser', { kind: 'change' }));
    expect(d.chosen).toMatchObject({ profileId: 'claude:sonnet', model: 'sonnet', tier: 'standard', payer: 'plan' });
    expect(d.skipped.some((s) => s.code === 'unrated')).toBe(false);
  });
});

describe('who pays orders agents inside a tier', () => {
  const both = (planState = READY) => [choice('claude:sonnet', 'claude', 'sonnet', { state: planState }), choice('api:sonnet', 'claude', 'claude-sonnet-5-5', { group: 'service' })];

  it('takes the plan before the paid API of the same tier', async () => {
    const d = await harness(both()).router.decide(request('fix it', { kind: 'change' }));
    expect(d.chosen).toMatchObject({ profileId: 'claude:sonnet', payer: 'plan' });
  });

  it('moves to the paid API when the plan is at its limit, and says why', async () => {
    const d = await harness(both(LIMITED)).router.decide(request('fix it', { kind: 'change' }));
    expect(d.chosen).toMatchObject({ profileId: 'api:sonnet', payer: 'api' });
    expect(d.factors.find((f) => f.code === 'payer')?.text).toContain('usage limit reached');
  });

  it('follows ACC_ROUTING_PAYER_ORDER', async () => {
    const d = await harness(both(), { ACC_ROUTING_PAYER_ORDER: 'api,plan' }).router.decide(request('fix it', { kind: 'change' }));
    expect(d.chosen?.profileId).toBe('api:sonnet');
    expect(() => loadConfig({ ACC_DATA_DIR: tempDir('payer'), ACC_ROUTING_PAYER_ORDER: 'plan,wallet' })).toThrow(/ACC_ROUTING_PAYER_ORDER/);
  });
});

describe('the cost line is honest about who pays', () => {
  const decision = (payer: 'plan' | 'api', legacyPayer: 'plan' | 'api' = 'plan'): RoutingDecision => ({
    chosen: { profileId: 'x', runtime: 'claude', model: 'm', tier: 't', effortProfile: null, personaId: null, payer },
    legacy: { profileId: 'claude', runtime: 'claude', model: null, tier: null, effortProfile: null, personaId: null, payer: legacyPayer },
    estimate: { usd: 0.72, lowUsd: 0.36, highUsd: 1.44, legacyUsd: 2.88, basis: 'policy-table' },
  }) as RoutingDecision;

  it('a plan pick is no extra charge, its dollars labelled as API rates', () => {
    expect(costText(decision('plan'))).toBe('On your plan, no extra charge (about $0.36 to $1.44 at API rates).');
    expect(shortCost(decision('plan'))).toBe('on your plan');
  });

  it('a paid pick shows its dollars', () => {
    expect(costText(decision('api'))).toBe('About $0.36 to $1.44.');
    expect(shortCost(decision('api'))).toBe('about $0.72');
  });
});
