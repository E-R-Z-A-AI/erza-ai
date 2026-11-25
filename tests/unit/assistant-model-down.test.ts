import { describe, expect, it } from 'vitest';
import { modelDown } from '../../server/src/features/assistant/answer.ts';
import { Catalog } from '../../server/src/features/assistant/catalog.ts';
import { decide } from '../../server/src/features/assistant/decide.ts';
import type { ChatService } from '../../server/src/features/models/index.ts';

const catalog = new Catalog({ projects: [{ id: 'p1', name: 'Backend' }], skills: [], schedules: [] }, 40);
const options = { threshold: 0.7, timeoutMs: 1_000, maxTokens: 200 };
const chat = (complete: ChatService['complete']): ChatService => ({ id: 'test-model', complete });

describe('a Chat model that does not answer', () => {
  it('is told apart from a reply that was not a decision', async () => {
    expect((await decide(chat(() => Promise.reject(new Error('401 invalid key'))), 'how many projects?', catalog, null, options)).fallback).toBe('unavailable');
    expect((await decide(chat(() => Promise.resolve('not json')), 'how many projects?', catalog, null, options)).fallback).toBe('failed');
  });

  it('says it ran out of time, not that the key is wrong, when the call times out', async () => {
    const slow = chat((_m, o) => new Promise((_r, reject) => { o?.signal?.addEventListener('abort', () => reject(o.signal!.reason)); }));
    const decided = await decide(slow, 'how many projects?', catalog, null, { ...options, timeoutMs: 50 });
    expect(decided).toMatchObject({ fallback: 'unavailable', timedOut: true });
    expect(modelDown('how many projects?', 'test-model', decided.timedOut).text).toMatch(/did not answer in time.*Ask again/);
    expect(modelDown('how many projects?', 'test-model', decided.timedOut).text).not.toContain('key');
    expect((await decide(chat(() => Promise.reject(new Error('401 invalid key'))), 'x', catalog, null, options)).timedOut).toBe(false);
  });

  it('is named to the person in their language, and the key is not blamed on them', () => {
    expect(modelDown('how many projects?', 'test-model').text).toMatch(/Chat model \(test-model\) did not answer.*Models page/);
    expect(modelDown('كم مشروع عندنا؟', 'test-model').text).toContain('Models');
  });
});
