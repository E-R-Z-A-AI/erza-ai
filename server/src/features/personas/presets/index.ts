import { roleLine, type PersonaDeniable, type PersonaPreset, type PersonaV2Fields } from '../../../../../contracts/api.ts';
import { emptyPicked } from '../legacy.ts';
import { BUILDER_TEXT, RESEARCHER_TEXT, REVIEWER_TEXT, SPEC_WRITER_TEXT, TESTER_TEXT } from './texts.ts';

type Fields = PersonaPreset['fields'];
type Voice = Partial<Pick<Fields['personality'], 'traits' | 'thinking' | 'tone' | 'values' | 'pushesBack'>>;

const preset = (id: string, label: string, text: string, denies: PersonaDeniable[], voice: Voice, suggestedSkills: string[]): PersonaPreset => ({
  id, label, suggestedSkills,
  fields: {
    identity: { name: label, symbol: null, purpose: roleLine(text) },
    personality: { traits: emptyPicked(), thinking: null, tone: null, language: 'auto', values: emptyPicked(), pushesBack: emptyPicked(), freeText: text, ...voice },
    instructionsFile: null,
    skills: { library: [], own: [] }, tools: { mcp: [], connectors: [] }, knowledge: { sources: [], learn: false },
    limits: { denies, budgetUsdPerMonth: null, ceiling: null }, next: null,
  } satisfies Omit<PersonaV2Fields, 'profileId'>,
});

export const PERSONA_PRESETS: PersonaPreset[] = [
  preset('builder', 'Builder', BUILDER_TEXT, [], { traits: { picks: ['pragmatic', 'methodical'], other: [] }, values: { picks: ['simplicity', 'correctness'], other: [] }, pushesBack: { picks: ['scope-creep', 'untested-change'], other: [] } }, ['tdd']),
  preset('reviewer', 'Reviewer', REVIEWER_TEXT, ['write'], { traits: { picks: ['careful', 'skeptical', 'direct'], other: [] }, thinking: 'risk-first', values: { picks: ['correctness', 'evidence'], other: [] }, pushesBack: { picks: ['unverified-claim'], other: [] } }, ['code-review']),
  preset('tester', 'Tester', TESTER_TEXT, [], { traits: { picks: ['thorough', 'skeptical'], other: [] }, thinking: 'test-first', values: { picks: ['evidence'], other: [] } }, ['tdd']),
  preset('spec-writer', 'Spec writer', SPEC_WRITER_TEXT, ['shell', 'network'], { traits: { picks: ['thorough', 'patient'], other: [] }, tone: 'plain', values: { picks: ['clarity'], other: [] }, pushesBack: { picks: ['vague-request'], other: [] } }, []),
  preset('researcher', 'Researcher', RESEARCHER_TEXT, ['write'], { traits: { picks: ['curious', 'careful'], other: [] }, thinking: 'evidence-first', values: { picks: ['evidence'], other: [] }, pushesBack: { picks: ['unverified-claim'], other: [] } }, []),
];
