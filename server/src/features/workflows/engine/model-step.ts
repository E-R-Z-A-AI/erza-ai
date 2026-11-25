import { generateText } from 'ai';
import { answerOutput } from '../agent/structured.ts';
import { languageModel, type Egress, type ProfileModels } from './model-provider.ts';
import type { RuntimeBindings, StepRequest } from './port.ts';
import { callCost, type CostDeps } from './step-cost.ts';

export interface ModelStepDeps extends CostDeps { maxTokens: number; egress?: (req: StepRequest) => Promise<Egress> }

// One multi-provider library makes the call; the profile says which model and key.
export function modelStep({ profiles, env, providerKey, ollamaTimeoutMs, authFailed, maxTokens, price, egress }: ModelStepDeps): RuntimeBindings['model'] {
  return async (req) => {
    const model = await languageModel({ profiles, env, providerKey, ollamaTimeoutMs, authFailed }, req.profileId, await egress?.(req));
    const content = req.parts?.length ? [...req.parts.map((p) => (p.type === 'text' ? { type: 'text' as const, text: p.text } : { type: 'image' as const, image: p.data, mediaType: p.mediaType })), { type: 'text' as const, text: req.prompt }] : null;
    const { text, usage } = await generateText({ model, ...(req.system ? { system: req.system } : {}), ...(content ? { messages: [{ role: 'user' as const, content }] } : { prompt: req.prompt }), maxOutputTokens: maxTokens, abortSignal: req.signal, ...(req.json ? { output: answerOutput() } : {}) });
    req.emit({ kind: 'token', nodeId: req.nodeId, text });
    return { text, tokens: { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 }, costUsd: callCost({ profiles, env, providerKey, price }, req.profileId, usage.inputTokens ?? 0, usage.outputTokens ?? 0) };
  };
}
