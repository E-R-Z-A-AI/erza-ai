import { describe, expect, it } from 'vitest';
import { suggestEffort } from '../../server/src/features/routing/suggest.ts';
import { resolveEffort, withProfileCaps } from '../../server/src/features/sessions/effort.ts';
import { DEFAULT_EFFORT_PROFILES, parseEffortProfiles } from '../../server/src/shared/effort-profiles.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = (env: Record<string, string> = {}) => loadConfig({ ACC_DATA_DIR: '.', ...env });

describe('effort profiles in config', () => {
  it('ships light, standard, deep and planner', () => {
    expect(DEFAULT_EFFORT_PROFILES.map((p) => p.id)).toEqual(['light', 'standard', 'deep', 'planner']);
  });
  it('replaces a default field by field and adds new ids', () => {
    const list = parseEffortProfiles('[{"id":"deep","maxTurns":120},{"id":"quick","effort":"light","budgetUsd":null}]', 'ACC_PROFILES');
    expect(list.find((p) => p.id === 'deep')).toMatchObject({ effort: 'deep', maxTurns: 120, budgetUsd: 10 });
    expect(list.find((p) => p.id === 'quick')).toMatchObject({ effort: 'light', budgetUsd: null });
  });
  it('rejects bad input', () => {
    expect(() => parseEffortProfiles('nope', 'ACC_PROFILES')).toThrow(/JSON/);
    expect(() => parseEffortProfiles('[{"id":"x"}]', 'ACC_PROFILES')).toThrow(/effort/);
    expect(() => parseEffortProfiles('[{"id":"deep","maxTurns":1.5}]', 'ACC_PROFILES')).toThrow(/whole/);
  });
  it('refuses a default that names no profile', () => {
    expect(() => config({ ACC_PROFILE_DEFAULT: 'missing' })).toThrow(/ACC_PROFILE_DEFAULT/);
    expect(config({ ACC_PROFILE_DEFAULT: 'deep' }).effortProfileDefault).toBe('deep');
  });
});

describe('resolving a session effort', () => {
  it('is absent when nothing was chosen', () => {
    expect(resolveEffort(config(), 'claude', null, {})).toBeNull();
  });
  it('takes the default profile and keeps its caps', () => {
    const e = resolveEffort(config({ ACC_PROFILE_DEFAULT: 'light' }), 'claude', null, {})!;
    expect(e).toMatchObject({ requested: 'light', profileId: 'light', level: 'low' });
    expect(e.caps).toEqual({ minutes: 10, turns: 15, budgetUsd: 0.5 });
  });
  it('lets an explicit effort replace the default profile', () => {
    expect(resolveEffort(config({ ACC_PROFILE_DEFAULT: 'light' }), 'codex', null, { effort: 'deep' })).toMatchObject({ requested: 'deep', level: 'high' });
  });
  it('sends nothing to a runtime with no effort levels', () => {
    expect(resolveEffort(config(), 'acp', null, { effort: 'deep' })).toMatchObject({ level: null });
  });
  it('names an unknown profile', () => {
    expect(() => resolveEffort(config(), 'claude', null, { profile: 'nope' })).toThrow(/No effort profile/);
  });
});

describe('profile caps on the run ceiling', () => {
  const caps = { minutes: 10, turns: 15, budgetUsd: 0.5 };
  it('fills open limits', () => {
    expect(withProfileCaps({ minutes: null, turns: null, budgetUsd: null }, caps)).toEqual(caps);
  });
  it('never loosens a set limit', () => {
    expect(withProfileCaps({ minutes: 5, turns: 100, budgetUsd: 0.1 }, caps)).toEqual({ minutes: 5, turns: 15, budgetUsd: 0.1 });
  });
  it('leaves the ceiling alone without caps', () => {
    const own = { minutes: 3, turns: null, budgetUsd: null };
    expect(withProfileCaps(own, undefined)).toBe(own);
  });
});

describe('suggesting an effort from the kind of work and risk', () => {
  const profiles = DEFAULT_EFFORT_PROFILES;
  const byKind = loadConfig({ ACC_DATA_DIR: '.' }).effortByKind;
  it('maps kinds to profiles', () => {
    expect(suggestEffort('question', [], profiles, byKind)?.profile).toBe('light');
    expect(suggestEffort('summary', [], profiles, byKind)?.profile).toBe('light');
    expect(suggestEffort('change', [], profiles, byKind)?.profile).toBe('standard');
    expect(suggestEffort('plan', [], profiles, byKind)?.profile).toBe('planner');
    expect(suggestEffort('review', [], profiles, byKind)?.profile).toBe('deep');
    expect(suggestEffort('unknown', [], profiles, byKind)?.profile).toBe('standard');
  });
  it('moves flagged work to deep and says why', () => {
    const s = suggestEffort('question', [{ flag: 'production', word: 'deploy' }], profiles, byKind)!;
    expect(s).toMatchObject({ profile: 'deep', effort: 'deep' });
    expect(s.reason).toContain('deploy');
  });
  it('suggests nothing when the profile was removed', () => {
    expect(suggestEffort('change', [], profiles.filter((p) => p.id !== 'standard'), byKind)).toBeNull();
  });
});
