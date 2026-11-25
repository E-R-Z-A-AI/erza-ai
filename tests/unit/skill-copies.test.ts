import { describe, expect, it } from 'vitest';
import type { SkillSummary } from '../../contracts/api.ts';
import { contentKey, foldCopies } from '../../server/src/features/skills/copies.ts';
import { mergeBlocker } from '../../server/src/features/skills/merge/eligibility.ts';

const skill = (id: string, name: string, scope: SkillSummary['scope'], collection: string, projectId: string | null = null): SkillSummary =>
  ({ id, name, description: '', scope, collection, path: `/${collection}/${name}`, compatibility: null, projectId, sameName: 0 });
const text = (body: string, nl = '\n') => `---\nname: x\ndescription:  Does   a thing\n---\n${body}`.replaceAll('\n', nl);

describe('contentKey', () => {
  it('ignores line endings, spacing and frontmatter layout, not wording', () => {
    expect(contentKey(text('Run it.\nThen stop.'))).toBe(contentKey(text('Run it.\n\nThen   stop. \n', '\r\n')));
    expect(contentKey(text('Run it.'))).not.toBe(contentKey(text('Run it twice.')));
  });
});

describe('foldCopies', () => {
  const keys: Record<string, string> = { a1: 'same', a2: 'same', a3: 'same', b1: 'one', b2: 'two', c1: 'same', c2: 'same', d1: 'x', d2: 'x' };
  const key = (s: SkillSummary) => keys[s.id] ?? s.id;

  it('shows a repository mirrored in .claude and .agents once, with where else it is', () => {
    const { kept, alias } = foldCopies([skill('d1', 'coverage-analysis', 'project', 'StudioV2', 'p1'), skill('d2', 'coverage-analysis', 'project', 'StudioV2', 'p1')], key);
    expect(kept.map((s) => s.id)).toEqual(['d1']);
    expect(kept[0].alsoIn).toHaveLength(1);
    expect(alias.get('d2')).toBe('d1');
  });

  it('folds a repository or plugin copy into the one you own', () => {
    const { kept } = foldCopies([skill('a1', 'brag-slim', 'plugin', 'brag'), skill('a2', 'brag-slim', 'user', '~/.agents/skills'), skill('a3', 'brag-slim', 'project', 'StudioV2', 'p1')], key);
    expect(kept.map((s) => s.id)).toEqual(['a2']);
    expect(kept[0].alsoIn?.map((a) => a.scope).sort()).toEqual(['plugin', 'project']);
  });

  it('never folds identical copies from two different repositories together', () => {
    const { kept } = foldCopies([skill('c1', 'harness-kit', 'project', 'NOVA', 'p1'), skill('c2', 'harness-kit', 'project', 'meeting-min', 'p2')], key);
    expect(kept).toHaveLength(2);
  });

  it('keeps same-name skills with different text as separate versions', () => {
    const { kept } = foldCopies([skill('b1', 'impeccable', 'user', '~/.agents/skills'), skill('b2', 'impeccable', 'user', '~/.claude/skills')], key);
    expect(kept).toHaveLength(2);
    expect(kept[0].alsoIn).toBeUndefined();
  });
});

describe('mergeBlocker', () => {
  const mine = (name: string, description: string, projectId: string | null = null) => ({ name, description, scope: (projectId ? 'project' : 'user') as SkillSummary['scope'], projectId, collection: 'c' });
  const doc = 'Hand a long running task to an interactive Codex session in its own terminal';

  it('allows two editable skills that do the same job', () => {
    expect(mergeBlocker([mine('delegate-to-codex', doc, 'p1'), mine('delegate-to-codex', `${doc} window`, 'p1')], 0.4)).toBeNull();
  });
  it('refuses plugin-managed and pack-installed skills', () => {
    expect(mergeBlocker([mine('a', doc), { ...mine('a', doc), scope: 'plugin' }], 0.4)).toMatch(/plugin/);
    expect(mergeBlocker([mine('a', doc), { ...mine('a', doc), origin: { pack: 'p', repo: 'r', commit: 'c', license: 'MIT', scripts: false } }], 0.4)).toMatch(/pack/);
  });
  it('refuses skills from different repositories', () => {
    expect(mergeBlocker([mine('harness-kit', doc, 'p1'), mine('harness-kit', doc, 'p2')], 0.4)).toMatch(/different repositories/);
  });
  it('refuses per-agent variants of one skill', () => {
    expect(mergeBlocker([mine('git-guardrails-claude-code', 'Set up Claude Code hooks to block dangerous git commands'), mine('git-guardrails-Codex', 'Set up Codex hooks to block dangerous git commands')], 0.4)).toMatch(/different agents/);
  });
  it('refuses skills that merely share a name or some words but do different jobs', () => {
    expect(mergeBlocker([mine('figma-use-figjam', 'Use the Figma tool to draw boards and stickies'), mine('figma-use-slides', 'Use the Figma tool to build presentation decks')], 0.4)).toMatch(/different jobs/);
  });
});
