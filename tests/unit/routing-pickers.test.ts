import { describe, expect, it } from 'vitest';
import { assistantPicker, planPicker, profileRouter, tierOfModel } from '../../server/src/features/routing/index.ts';
import { teamPreamble } from '../../server/src/features/team/settings.ts';
import { harness } from '../support/routing.ts';

describe('the pickers for the other entry points', () => {
  const h = harness();

  it('a node that lets routing choose gets one of its own listed profiles, and keeps its own when none fits', async () => {
    const route = profileRouter(h.router);
    const step = { projectId: 'p1', prompt: 'fix the parser', profileId: 'claude:haiku', executor: { kind: 'change' as const, profileIds: ['claude:haiku', 'claude:sonnet', 'claude:opus'] } };
    expect(await route(step)).toBe('claude:sonnet');
    expect(await route({ ...step, executor: { ...step.executor, profileIds: ['not-listed'] } })).toBe('claude:haiku');
    expect(await route({ ...step, executor: { ...step.executor, profileIds: ['claude:haiku'] } })).toBe('claude:haiku');
    expect(await route({ ...step, executor: undefined })).toBe('claude:haiku');
  });

  it('a plan step is a change on the runtime; the planner is a plan, one tier higher', async () => {
    const pick = planPicker(h.deps, h.router);
    const step = await pick({ projectId: 'p1', runtimeId: 'claude', text: 'rename it', step: true });
    const planner = await pick({ projectId: 'p1', runtimeId: 'claude', text: 'plan the work', step: false });
    expect(step).toMatchObject({ model: 'claude-sonnet-5-5', routing: { source: 'plan-step', kind: 'change' } });
    expect(planner).toMatchObject({ model: 'claude-opus-5-5', routing: { kind: 'plan' } });
    expect(planner?.effort).toBeUndefined();
  });

  it('an Ask ERZA proposal uses the pick only when nothing is flagged risky', async () => {
    const pick = assistantPicker(h.router);
    expect(await pick({ projectId: 'p1', text: 'what does the parser do?' })).toMatchObject({ profileId: 'claude:haiku', routing: { source: 'assistant' } });
    expect(await pick({ projectId: 'p1', text: 'delete the production database' })).toBeNull();
  });

  it('the team lead is told each profile tier and that auto exists', () => {
    const profiles = [{ id: 'claude:sonnet', label: 'Sonnet', runtime: 'claude', model: 'claude-sonnet-5-5', local: false, description: '', available: true, tier: tierOfModel(h.deps.catalog(), 'claude-sonnet-5-5') }];
    const text = teamPreamble({ maxParallel: 2, allowedProfiles: ['claude:sonnet'], isolateChildren: false, budget: 5 } as never, profiles);
    expect(text).toContain('tier standard');
    expect(text).toContain('"auto"');
  });
});
