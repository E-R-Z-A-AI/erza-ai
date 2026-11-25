import { describe, expect, it } from 'vitest';
import type { ChatService } from '../../server/src/features/models/index.ts';
import { withCompanions } from '../../server/src/features/skills/graph/expand.ts';
import { type GraphEntry, mentionedNames, SkillGraph } from '../../server/src/features/skills/graph/graph.ts';
import { routerTuning } from '../../server/src/features/skills/index.ts';
import { intentPool } from '../../server/src/features/skills/intent/candidates.ts';
import { IntentRefiner } from '../../server/src/features/skills/intent/refiner.ts';
import { TaskRewriter } from '../../server/src/features/skills/intent/rewrite.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const entry = (name: string, body = '', collection = 'mine', metadata: Record<string, string> = {}): GraphEntry => ({ id: name, name, collection, body, metadata });
const choice = (name: string, score = 1) => ({ id: name, name, score, reason: 'matched' });
const caps = { seeds: 1, companions: 1, minWeight: 1, hubLimit: 4 };

describe('skill graph', () => {
  it('reads slash, backtick, "X skill", skill: "X" and folder-link mentions', () => {
    expect([...mentionedNames('Run /hyperframes-cli, see `media-use`, use the arabic-design skill, skill: "impeccable", [x](../tdd/SKILL.md)')])
      .toEqual(expect.arrayContaining(['hyperframes-cli', 'media-use', 'arabic-design', 'impeccable', 'tdd']));
  });

  it('links references both ways, families within one source, and declared relations', () => {
    const g = new SkillGraph([entry('video', 'Use `audio` for music.'), entry('audio'), entry('pm-a', '', 'plugin'), entry('pm-b', '', 'plugin'), entry('pm-c', '', 'other'), entry('deck', '', 'mine', { requires: 'charts' }), entry('charts')]);
    expect(g.links('video')[0]).toMatchObject({ id: 'audio', kind: 'references' });
    expect(g.links('audio')[0]).toMatchObject({ id: 'video', kind: 'referenced-by' });
    expect(g.links('pm-a').map((l) => l.id)).toEqual(['pm-b']);
    expect(g.links('deck')[0]).toMatchObject({ id: 'charts', kind: 'declared' });
    expect(g.citedBy('audio')).toEqual([{ id: 'video', name: 'video' }]);
  });

  it('never links a skill to another copy of itself', () => {
    expect(new SkillGraph([{ ...entry('dup', 'see `dup`'), id: 'a' }, { ...entry('dup'), id: 'b' }]).links('a')).toEqual([]);
  });
});

describe('graph companions', () => {
  const g = new SkillGraph([entry('video', 'Use `audio` and `captions`.'), entry('audio'), entry('captions'), entry('hub'), ...['a', 'b', 'c', 'd', 'e'].map((n) => entry(n, 'see `hub`'))]);

  it('keeps every ranked pick and adds linked skills after them, under the cap', () => {
    const out = withCompanions([choice('video'), choice('d')], g, () => true, caps);
    expect(out.slice(0, 2).map((c) => c.id)).toEqual(['video', 'd']);
    expect(out).toHaveLength(3);
    expect(out[2].reason).toBe('goes with video: referenced by it');
  });

  it('adds nothing to an empty pick, skips disabled skills and hubs', () => {
    expect(withCompanions([], g, () => true, caps)).toEqual([]);
    expect(withCompanions([choice('video')], g, (id) => id !== 'audio', caps).map((c) => c.id)).toEqual(['video', 'captions']);
    expect(withCompanions([choice('a')], g, () => true, caps).map((c) => c.id)).toEqual(['a']);
  });
});

describe('intent refiner', () => {
  const config = loadConfig({ ACC_SKILL_INTENT_TIMEOUT_MS: '50' });
  const chat = (reply: string): ChatService => ({ id: 'test:model', complete: async () => reply });
  const slow: ChatService = { id: 'test:model', complete: (_m, o) => new Promise((_r, reject) => o?.signal?.addEventListener('abort', () => reject(o.signal!.reason))) };
  const input = (c: ChatService | null) => ({ task: 'make a video', stage: null, candidates: [choice('video'), choice('audio')], deterministic: [choice('video')], describe: () => 'd', chat: c });

  it('adds the model choice to the words-only picks, or takes none when it says none is needed', async () => {
    const reply = '{"needed":true,"skills":["audio"],"reason":"music"}';
    expect((await new IntentRefiner(config).refine(input(chat(reply)))).chosen.map((c) => c.id)).toEqual(['audio', 'video']);
    const rerank = new IntentRefiner(loadConfig({ ACC_SKILL_INTENT_KEEP_WORDS: '0' }));
    expect((await rerank.refine(input(chat(reply)))).chosen.map((c) => c.id)).toEqual(['audio']);
    const none = await new IntentRefiner(config).refine(input(chat('{"needed":false,"skills":[],"reason":"general"}')));
    expect(none).toMatchObject({ noneNeeded: true, fallback: null, model: 'test:model' });
  });

  it('falls back to the words-only picks without a model, on bad replies and on timeout', async () => {
    for (const c of [null, chat('not json'), chat('{"needed":true,"skills":["ghost"],"reason":""}'), slow]) {
      const r = await new IntentRefiner(config).refine(input(c));
      expect(r.chosen.map((k) => k.id)).toEqual(['video']);
      expect(r.fallback).toBeTruthy();
    }
  });
});

describe('intent candidates', () => {
  it('rewrites only tasks that are not all in Latin script', () => {
    expect(TaskRewriter.needed('Fix the login page')).toBe(false);
    expect(TaskRewriter.needed('صلّح صفحة الدخول')).toBe(true);
    expect(TaskRewriter.needed('صلّح login page')).toBe(true);
  });

  it('takes skills close in meaning with no threshold, within the enabled set and the limit', () => {
    const corpus = ['alpha', 'beta', 'gamma', 'delta'].map((name) => ({ id: name, name, description: `${name} work`, scope: 'user' as const, collection: 'mine', path: `/s/${name}/SKILL.md`, compatibility: null, projectId: null, sameName: 0 }));
    const meaning = new Map([['alpha', 0.1], ['beta', 0.05], ['gamma', 0.3], ['delta', 0.2]]);
    const pool = intentPool(corpus, { prompt: 'unrelated words', stage: null, enabledIds: ['alpha', 'beta', 'gamma'], semantic: null, meaning, rewrite: null, tuning: routerTuning(loadConfig({})), sizes: { lexical: 5, semantic: 2, rewrite: 5, limit: 25 }, graph: null, caps });
    expect(pool.deterministic).toEqual([]);
    expect(pool.candidates.map((c) => c.id)).toEqual(['gamma', 'alpha']);
  });
});
