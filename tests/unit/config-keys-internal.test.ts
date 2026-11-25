import { describe, expect, it } from 'vitest';
import table from '../../server/src/shared/config-keys.json' with { type: 'json' };

type Rule = string | { plain?: unknown; internal?: boolean; settable?: boolean; risky?: string };

describe('config-keys.json', () => {
  it('never marks a labelled (plain) or person-settable key as internal', () => {
    const both = Object.entries(table as Record<string, Rule>).filter(([, r]) => typeof r === 'object' && r.internal && (r.plain || r.settable)).map(([k]) => k);
    expect(both).toEqual([]);
  });

  it('never hides a risky key as internal, so its confirm is always in sight', () => {
    expect(Object.entries(table as Record<string, Rule>).filter(([, r]) => typeof r === 'object' && r.internal && r.risky).map(([k]) => k)).toEqual([]);
  });
});
