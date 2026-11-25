import { describe, expect, it } from 'vitest';
import { skillOpenedAt, type SessionEvent } from '../../contracts/api.ts';
import { findConflicts } from '../../server/src/features/skills/sets/conflicts.ts';
import { orderSet, stageOf, type SetSkill } from '../../server/src/features/skills/sets/order.ts';

const tuning = { stageOrder: ['explore', 'plan', 'build', 'write', 'review'] as const, quoteChars: 160 };
const conflictTuning = { overlap: 0.25, ruleShared: 3, quoteChars: 160, maxReported: 6 };
const skill = (name: string, description: string, body = ''): SetSkill => ({ id: `id-${name}`, name, description, body });
const ids = (skills: SetSkill[]) => orderSet(skills, tuning).map((s) => s.name);

describe('the order of a skill set', () => {
  it('follows a skill that says another must come first, and quotes it as the reason', () => {
    const steps = orderSet([skill('pm-prd', 'Product requirements doc.', 'Run pm-personas first, so the requirements name real people.'), skill('pm-personas', 'Personas.')], tuning);
    expect(steps.map((s) => s.name)).toEqual(['pm-personas', 'pm-prd']);
    expect(steps[0]).toMatchObject({ basis: 'skill-text' });
    expect(steps[0].reason).toContain('pm-prd says "Run pm-personas first');
  });

  it('reads "X first, then Y" and "feeds into" in the order written', () => {
    expect(ids([skill('seo-fix', 'Fix pages.'), skill('seo-audit', 'Audit pages.'), skill('seo-hub', 'Hub.', 'Use seo-audit first, then seo-fix for what it found.')])).toEqual(['seo-audit', 'seo-fix', 'seo-hub']);
    expect(ids([skill('fig-build', 'Build it.'), skill('fig-spec', 'Spec.', 'The spec feeds into fig-build.')])).toEqual(['fig-spec', 'fig-build']);
  });

  it('falls back to the kind of work, read from the name, and says which kinds it compared', () => {
    const steps = orderSet([skill('page-audit', 'Look over a change.'), skill('implement-feature', 'Make it work.'), skill('market-research', 'Find what exists.')], tuning);
    expect(steps.map((s) => s.stage)).toEqual(['explore', 'build', 'review']);
    expect(steps.every((s) => s.basis === 'stage')).toBe(true);
    expect(steps[2].reason).toBe('review comes after build: it checks the work done before it');
    expect(stageOf({ name: 'helper', description: 'Audit a page. Then build.' })).toBe('review');
  });

  it('keeps the picked order and says so when nothing places a skill', () => {
    const steps = orderSet([skill('zeta', 'Something.'), skill('alpha', 'Other thing.')], tuning);
    expect(steps.map((s) => s.name)).toEqual(['zeta', 'alpha']);
    expect(steps.every((s) => s.basis === 'kept' && s.reason.includes('keeps its place'))).toBe(true);
  });

  it('lets a skill\'s own text win over the kind of work, and ignores a statement that would make a loop', () => {
    const steps = ids([skill('code-review', 'Review.', 'Use write-report before any review.'), skill('write-report', 'Write.', 'Use code-review first.')]);
    expect(steps).toEqual(['write-report', 'code-review']);
  });

  it('gives the same order for the same input every time', () => {
    const set = [skill('page-audit', 'Look over.'), skill('zeta', 'x'), skill('pm-prd', 'PRD.', 'Run pm-personas first.'), skill('pm-personas', 'p'), skill('market-research', 'r')];
    const first = orderSet(set, tuning);
    for (let i = 0; i < 5; i++) expect(orderSet(set.map((s) => ({ ...s })), tuning)).toEqual(first);
  });
});

describe('what may clash in a skill set', () => {
  it('notes two skills describing the same step, quoting each', () => {
    const found = findConflicts([skill('react-testing', 'Write unit tests for React components.'), skill('react-tests', 'Unit tests for React components with mocks.')], conflictTuning);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'same-step', lines: [{ text: 'Write unit tests for React components' }, { text: 'Unit tests for React components with mocks' }] });
  });

  it('asks the person to read a never-line against a do-line, and never claims they conflict', () => {
    const found = findConflicts([
      skill('exports-a', 'Module style.', 'Always use default exports for React components.'),
      skill('lint-b', 'Lint rules.', 'Never use default exports for React components.'),
    ], conflictTuning);
    const rules = found.filter((c) => c.kind === 'rules');
    expect(rules).toHaveLength(1);
    expect(rules[0].note).toContain('ERZA cannot tell whether they clash; read both');
    expect(rules[0].note).not.toMatch(/\b(conflicts?|contradicts?|clashes)\b/i);
    expect(rules[0].lines.map((l) => l.text)).toEqual(['Always use default exports for React components.', 'Never use default exports for React components.']);
  });

  it('stays quiet for unrelated skills and stops at the reporting limit', () => {
    expect(findConflicts([skill('market-research', 'Find competitors.'), skill('code-review', 'Review a diff.')], conflictTuning)).toEqual([]);
    const many = Array.from({ length: 6 }, (_, i) => skill(`dup-${i}`, 'Write unit tests for React components.'));
    expect(findConflicts(many, { ...conflictTuning, maxReported: 2 })).toHaveLength(2);
  });
});

describe('when a session opened a skill', () => {
  let seq = 0;
  const call = (name: string, summary: string, paths?: string[]): SessionEvent => ({ kind: 'tool', phase: 'call', toolId: `t${++seq}`, name, summary, ...(paths ? { paths } : {}), seq, at: '', turn: 1 }) as SessionEvent;

  it('counts Claude\'s own Skill tool by folder name, plugin skills included', () => {
    const events = [call('Read', 'src/a.ts'), call('Skill', '{"skill":"report-writer"}'), call('Skill', '{"skill":"kit:meeting-notes"}')];
    expect(skillOpenedAt(events, 'C:\\skills\\report-writer\\SKILL.md')?.seq).toBe(events[1].seq);
    expect(skillOpenedAt(events, '/plugins/kit/skills/meeting-notes/SKILL.md')?.seq).toBe(events[2].seq);
    expect(skillOpenedAt(events, '/skills/report/SKILL.md')).toBeNull();
  });

  it('still counts a file read of its SKILL.md by any path form, and nothing else', () => {
    const events = [call('Read', 'Reading C:/Users/me/.claude/skills/tdd/SKILL.md'), call('Edit', 'src/tdd.ts', ['src/tdd.ts'])];
    expect(skillOpenedAt(events, 'C:\\Users\\me\\.claude\\skills\\tdd\\SKILL.md')).not.toBeNull();
    expect(skillOpenedAt([events[1]], '/x/tdd/SKILL.md')).toBeNull();
  });
});
