import { describe, expect, it } from 'vitest';
import { examples, homeMode } from '../../web/src/features/home/examples.ts';
import { firstUseWords } from '../../web/src/shared/firstUseWords.ts';

const facts = { agents: 'ready' as const, chatReady: false, sessions: 0 };

describe('Home on first use', () => {
  it('warns only when neither an agent nor a chat model can take a request', () => {
    expect(homeMode({ ...facts, agents: 'none' }).blocked).toBe(true);
    expect(homeMode(facts).blocked).toBe(false);
    expect(homeMode({ ...facts, agents: 'unchecked' }).blocked).toBe(false);
    expect(homeMode({ ...facts, agents: 'none', chatReady: true }).blocked).toBe(false);
  });
  it('claims nothing while the answers are still loading', () => {
    expect(homeMode({ ...facts, agents: null }).blocked).toBe(false);
    expect(homeMode({ ...facts, agents: 'none', chatReady: null }).blocked).toBe(false);
    expect(homeMode({ ...facts, agents: null }).canHandOff).toBe(false);
  });
  it('hands a request to an agent whenever one can be asked', () => {
    expect(homeMode(facts).canHandOff).toBe(true);
    expect(homeMode({ ...facts, agents: 'unchecked' }).canHandOff).toBe(true);
    expect(homeMode({ ...facts, agents: 'none' }).canHandOff).toBe(false);
  });
  it('leads with the question until there is a chat to come back to', () => {
    expect(homeMode(facts).opening).toBe(true);
    expect(homeMode({ ...facts, sessions: 1 }).opening).toBe(false);
  });
  it('asks for a folder only for the examples that need one', () => {
    for (const language of ['en', 'ar'] as const) {
      const asked: string[] = [];
      const w = firstUseWords(language);
      const chips = examples(w, (task) => asked.push(task));
      expect(chips.map((c) => Boolean(c.run))).toEqual([true, false, true]);
      for (const c of chips) c.run?.();
      expect(asked).toEqual([w.folder.task, w.code.task]);
    }
  });
});
