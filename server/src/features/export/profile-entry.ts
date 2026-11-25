import { openAiBase } from '../api-providers/index.ts';
import type { ProfileEntry } from './env-schema.ts';

interface Resolved { runtime: string; model: string | null; launch?: { baseUrl?: string; keyEnv?: string; keyProvider?: string } }

// "api.anthropic.com" becomes ANTHROPIC_API_KEY: a vault key has no variable of its own, and the runner reads one.
const keyNameOf = (baseUrl: string): string => {
  const labels = new URL(baseUrl).hostname.split('.').filter((l) => !/^\d+$/.test(l));
  const name = (labels.length > 1 ? labels[labels.length - 2] : labels[0] ?? 'model').replace(/\W/g, '_').toUpperCase();
  return `${name}_API_KEY`;
};

// The endpoint as ERZA calls it, so the runner reaches the same address the same way.
export function profileEntry(p: Resolved): ProfileEntry {
  const base = p.launch?.baseUrl;
  return {
    runtime: p.runtime, model: p.model,
    baseUrl: base ? (p.runtime === 'claude' ? openAiBase('anthropic-compatible', base) : base) : null,
    keyEnv: p.launch?.keyEnv || (p.launch?.keyProvider && base ? keyNameOf(base) : null),
  };
}
