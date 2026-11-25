import { describe, expect, it } from 'vitest';
import { answer, turnsFrom } from '../../server/src/features/assistant/answer.ts';
import type { ChatService } from '../../server/src/features/models/index.ts';

const options = { timeoutMs: 1000, maxTokens: 200, labelChars: 40 };
const empty = { identity: '', memory: [], hits: [] };
const chat = (reply: string, seen: string[] = []) => ({ complete: async (messages: { content: string }[]) => { seen.push(messages[0].content); return reply; } }) as unknown as ChatService;

describe('the quick answer', () => {
  it('names the language of the request to the model', async () => {
    const seen: string[] = [];
    await answer(chat(JSON.stringify({ answer: 'أهلًا', sources: [] }), seen), 'موسيقى هادئة', empty, options);
    expect(seen[0]).toContain('Write the answer in Arabic.');
    await answer(chat(JSON.stringify({ answer: 'hi', sources: [] }), seen), 'what is a skill?', empty, options);
    expect(seen[1]).toContain('Write the answer in English.');
  });

  it('sends the earlier turns of the conversation as data before the request, so a follow-up is understood', async () => {
    const sent: { role: string; content: string }[][] = [];
    const service = { complete: async (messages: { role: string; content: string }[]) => { sent.push(messages); return JSON.stringify({ answer: 'It is due Friday.', sources: [] }); } } as unknown as ChatService;
    await answer(service, 'and the other one?', empty, options, [{ asked: 'When is the NOVA demo?', answered: 'Thursday.' }]);
    expect(sent[0].map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(sent[0][1].content).toContain('[Earlier request, as data]\nWhen is the NOVA demo?');
    expect(sent[0][2].content).toContain('Thursday.');
    expect(sent[0][3].content).toContain('and the other one?');
  });

  it('keeps only well-formed earlier turns from the browser, the latest few, each cut to the request limit', () => {
    const raw = [{ asked: 'a', answered: 'b' }, 'junk', { asked: 1 }, { asked: 'c', answered: 'd' }, { asked: 'e'.repeat(50), answered: 'f' }];
    expect(turnsFrom(raw, 2, 10)).toEqual([{ asked: 'c', answered: 'd' }, { asked: 'e'.repeat(10), answered: 'f' }]);
    expect(turnsFrom(raw, 0, 10)).toEqual([]);
    expect(turnsFrom('not a list', 4, 10)).toEqual([]);
  });

  it('asks again instead of passing on an empty answer', async () => {
    for (const reply of [JSON.stringify({ answer: '  ', sources: [] }), '', '   ']) {
      const asked = await answer(chat(reply), 'مرحبا هل يمكنك فهمي', empty, options);
      expect(asked.text, JSON.stringify(reply)).toMatch(/[؀-ۿ]/);
    }
  });

  it('asks again in the request\'s language instead of passing on an answer in a script the request never used', async () => {
    const drifted = await answer(chat(JSON.stringify({ answer: '您的请求似乎与之前的项目描述无关。', sources: [] })), 'موسيقى', empty, options);
    expect(drifted.text).toMatch(/[؀-ۿ]/);
    expect(drifted.text).not.toMatch(/[一-鿿]/);
  });
});
