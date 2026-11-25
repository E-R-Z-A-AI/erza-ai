import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Record<string, unknown>[] = [];
vi.mock('ai', () => ({ generateText: vi.fn(async (args: Record<string, unknown>) => { calls.push(args); return { text: 'answer', usage: { inputTokens: 1, outputTokens: 1 } }; }) }));
vi.mock('../../server/src/features/workflows/engine/model-provider.ts', () => ({ languageModel: async () => 'MODEL' }));

const { modelStep } = await import('../../server/src/features/workflows/engine/model-step.ts');

const step = modelStep({ profiles: { resolve: () => null }, env: {}, providerKey: () => null, ollamaTimeoutMs: 1, maxTokens: 100, price: () => null } as never);
const req = (more: Record<string, unknown> = {}) => ({ runId: 'r', nodeId: 'n', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'o', projectId: null, signal: new AbortController().signal, emit: () => {}, profileId: 'p', prompt: 'Summarise', ...more }) as never;

beforeEach(() => { calls.length = 0; });

describe('model.call with attachments (AC-26)', () => {
  it('sends the parts and the prompt as one user message', async () => {
    const image = new Uint8Array([1, 2]);
    await step(req({ parts: [{ type: 'text', text: '<untrusted-content source="a">x</untrusted-content>' }, { type: 'image', data: image, mediaType: 'image/png' }] }));
    expect(calls[0].prompt).toBeUndefined();
    expect(calls[0].messages).toEqual([{ role: 'user', content: [{ type: 'text', text: '<untrusted-content source="a">x</untrusted-content>' }, { type: 'image', image, mediaType: 'image/png' }, { type: 'text', text: 'Summarise' }] }]);
  });

  it('without attachments the call is exactly the prompt call it was', async () => {
    await step(req());
    expect(Object.keys(calls[0]).sort()).toEqual(['abortSignal', 'maxOutputTokens', 'model', 'prompt']);
    expect(calls[0]).toMatchObject({ model: 'MODEL', prompt: 'Summarise', maxOutputTokens: 100 });
  });
});
