import { describe, expect, it } from 'vitest';
import type { ChatMessage, ChatService } from '../../server/src/features/models/index.ts';
import { draftWorkflow } from '../../server/src/features/workflows/draft/generate.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';

const def = (prompt: unknown) => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'model.call', config: { profileId: 'p', prompt, output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'next', to: 'end', toPort: 'in' }],
});

describe('the draft repair loop', () => {
  it('sends back the field, its pointer and the expected type when the model returns an object for a string', async () => {
    const seen: ChatMessage[][] = [];
    const replies = [JSON.stringify({ explanation: 'a', definition: def({ text: 'hi' }) }), JSON.stringify({ explanation: 'a', definition: def('hi') })];
    const chat: ChatService = { id: 'stub', complete: async (messages) => { seen.push([...messages]); return replies[seen.length - 1]; } };
    const out = await draftWorkflow(chat, celLanguage(2_000), 'ask a model', { attempts: 3, timeoutMs: 5_000, maxTokens: 1_000, schemaDepth: 2 });
    expect(out?.attempts).toBe(2);
    const fix = seen[1].at(-1)!.content;
    expect(fix).toContain('"prompt" should be text, not an object. (/nodes/1/config/prompt)');
    expect(fix).toContain('never an object');
  });
});
