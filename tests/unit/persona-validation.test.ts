import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { fieldsFromV1 } from '../../server/src/features/personas/legacy.ts';
import { validPersonaV2 } from '../../server/src/features/personas/validate.ts';

const config = loadConfig({});
const good = () => structuredClone(fieldsFromV1({ name: 'Writer', instructions: 'Write plainly.', instructionsFile: null, profileId: 'claude', denies: [], budgetUsdPerMonth: null, next: null })) as unknown as Record<string, unknown>;
const with_ = (patch: (o: any) => void) => { const o = good() as any; patch(o); return o; };

describe('validPersonaV2 (AC-9)', () => {
  it('accepts a complete persona and stores picks in the constant order', () => {
    const fields = validPersonaV2(with_((o) => { o.personality.traits = { picks: ['bold', 'direct'], other: ['dry wit'] }; }), config);
    expect(fields.personality.traits).toEqual({ picks: ['direct', 'bold'], other: ['dry wit'] });
  });

  it.each([
    ['an unknown pick', (o: any) => { o.personality.traits.picks = ['charming']; }],
    ['an unknown tone', (o: any) => { o.personality.tone = 'sarcastic'; }],
    ['an unknown top-level field', (o: any) => { o.id = 'x'; }],
    ['an unknown limits field', (o: any) => { o.limits.root = true; }],
    ['a hidden character in an other item', (o: any) => { o.personality.values.other = ['safe‮ty']; }],
    ['a hidden character in the free text', (o: any) => { o.personality.freeText = 'do ​this'; }],
    ['a newline in an other item', (o: any) => { o.personality.pushesBack.other = ['a\nb']; }],
    ['an over-long other item', (o: any) => { o.personality.traits.other = ['x'.repeat(config.personaItemChars + 1)]; }],
    ['too many other items', (o: any) => { o.personality.traits.other = Array.from({ length: config.personaListItems + 1 }, () => 'a'); }],
    ['an over-long free text', (o: any) => { o.personality.freeText = 'x'.repeat(config.personaInstructionChars + 1); }],
    ['a ceiling that cannot be honoured yet', (o: any) => { o.limits.ceiling = { connections: [], hosts: [], secrets: [], paths: [], risky: [], code: false }; }],
    ['a connector binding, which no session would honour yet', (o: any) => { o.tools.connectors = ['slack']; }],
    ['a library skill with an extra field', (o: any) => { o.skills.library = [{ skillId: 'x', root: true }]; }],
    ['a library skill id with a newline', (o: any) => { o.skills.library = [{ skillId: 'a\nb' }]; }],
    ['too many connections', (o: any) => { o.tools.mcp = Array.from({ length: config.personaListItems + 1 }, (_, i) => `c${i}`); }],
    ['a relative instructions file', (o: any) => { o.instructionsFile = 'notes.md'; }],
    ['a denied tier that cannot be denied', (o: any) => { o.limits.denies = ['read']; }],
  ])('refuses %s', (_name, patch) => {
    expect(() => validPersonaV2(with_(patch), config)).toThrow();
  });

  it('keeps library skills and connections, without duplicates (phase 3)', () => {
    const fields = validPersonaV2(with_((o) => { o.skills.library = [{ skillId: 'pdf' }, { skillId: 'pdf' }, { skillId: 'git' }]; o.tools.mcp = ['github', 'github']; }), config);
    expect(fields.skills).toEqual({ library: [{ skillId: 'pdf' }, { skillId: 'git' }], own: [] });
    expect(fields.tools).toEqual({ mcp: ['github'], connectors: [] });
  });

  it('lets Arabic joiners through in the free text', () => {
    expect(() => validPersonaV2(with_((o) => { o.personality.freeText = 'مرحباً می‌خواهم ERZA'; }), config)).not.toThrow();
  });
});
