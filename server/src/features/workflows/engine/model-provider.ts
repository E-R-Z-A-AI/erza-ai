import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { hideKey, openAiBase } from '../../api-providers/index.ts';
import { ensureOllamaContext, type ResolvedProfile } from '../../sessions/index.ts';

export interface ProfileModels {
  profiles: { resolve(id: string): ResolvedProfile | null };
  env: NodeJS.ProcessEnv;
  providerKey: (providerId: string) => Promise<string | undefined>;
  ollamaTimeoutMs?: number;
  authFailed?: (profileId: string, failure: string | null) => void;
}

// A reason a call to this address is refused under the policy of the step, or null.
export type Egress = (url: string) => string | null;

// A failure or an error body that echoes the key is rewritten here, before the SDK turns it into a message.
const AUTH_STATUS = [401, 403];
const addressOf = (input: Parameters<typeof fetch>[0]) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
function checkEgress(refuse: Egress | undefined, input: Parameters<typeof fetch>[0]): void {
  const refusal = refuse?.(addressOf(input));
  if (refusal) throw new Error(refusal);
}

const guarded = (key: string, onAuth?: (failure: string | null) => void, refuse?: Egress): typeof fetch => async (input, init) => {
  checkEgress(refuse, input);
  try {
    const response = await fetch(input, init);
    if (response.ok) { onAuth?.(null); return response; }
    const body = hideKey(await response.text(), key);
    if (AUTH_STATUS.includes(response.status)) onAuth?.(`The provider refused the API key (${response.status}); check the key on the Models screen.`);
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    if (error instanceof Error) error.message = hideKey(error.message, key);
    throw error;
  }
};

// The model and its key come from the agent profile and the provider setting it names; a stored key is read now, not kept.
export async function languageModel({ profiles, env, providerKey, ollamaTimeoutMs, authFailed }: ProfileModels, profileId: string, refuse?: Egress): Promise<LanguageModel> {
  const profile = profiles.resolve(profileId);
  if (!profile) throw new Error(`There is no agent profile "${profileId}".`);
  if (profile.refused) throw new Error(profile.refused);
  const base = profile.launch?.baseUrl;
  if (!base || !profile.model) throw new Error(`The profile "${profileId}" names no API endpoint and model; a model step needs an API provider profile.`);
  if (profile.launch?.ollama && ollamaTimeoutMs) {
    await ensureOllamaContext(profile.launch.ollama, ollamaTimeoutMs).catch((e: Error) => {
      throw e.name === 'TimeoutError' ? new Error(`Ollama did not answer within ${ollamaTimeoutMs} ms while preparing ${profile.launch!.ollama!.model} (a busy local model is slow to reply); raise ACC_PROBE_TIMEOUT_MS.`) : e;
    });
  }
  const keyEnv = profile.launch?.keyEnv;
  const stored = profile.launch?.keyProvider;
  const apiKey = stored ? await providerKey(stored) : keyEnv ? env[keyEnv] : undefined;
  if (keyEnv && !apiKey) throw new Error(`The key ${keyEnv} of the profile "${profileId}" is not set.`);
  const baseURL = profile.runtime === 'claude' ? openAiBase('anthropic-compatible', base) : base;
  return createOpenAICompatible({ name: profile.id, baseURL, ...(apiKey ? { apiKey, fetch: guarded(apiKey, authFailed && ((f) => authFailed(profileId, f)), refuse) } : refuse ? { fetch: ((input, init) => { checkEgress(refuse, input); return fetch(input, init); }) as typeof fetch } : {}), includeUsage: true })(profile.model);
}
