import type { ProviderProtocol } from '../../../../contracts/api.ts';

// What an OpenAI-shaped client appends /chat/completions to: Ollama (docs.ollama.com/api/openai-compatible) and
// Anthropic (platform.claude.com/docs/en/api/openai-sdk) serve that shape under /v1.
export const openAiBase = (protocol: ProviderProtocol | string, baseUrl: string): string =>
  (protocol === 'ollama' || protocol === 'anthropic-compatible' ? `${baseUrl.replace(/\/+$/, '')}/v1` : baseUrl);
