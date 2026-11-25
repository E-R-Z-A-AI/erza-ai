import type { CatalogPrice } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { DiscoveredModel } from './catalog.ts';

export type VendorProvider = 'gemini' | 'xai';

const NOT_AGENT = /image|tts|live|audio|embed|transcribe|omni|robot|imagen|veo|lyria|decision/i;
const GEMINI_PAGES = 10;
// xAI quotes token prices in USD cents per 100 million tokens.
const XAI_UNIT_PER_M = 10_000;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

// The OpenAI-compatible endpoint and the native one both name a Gemini model "models/<id>"; the CLI and the API take the bare id.
export const bareModelId = (id: string): string => id.replace(/^models\//, '');

export function parseGeminiModels(body: unknown): { models: DiscoveredModel[]; next: string | null } {
  const b = rec(body);
  const models = (Array.isArray(b.models) ? b.models : []).flatMap((raw): DiscoveredModel[] => {
    const m = rec(raw);
    const id = typeof m.name === 'string' ? bareModelId(m.name) : '';
    if (!id) return [];
    const methods = strs(m.supportedGenerationMethods);
    return [{ provider: 'gemini', id, local: false, contextTokens: num(m.inputTokenLimit), toolCalling: methods.length ? methods.includes('generateContent') && !NOT_AGENT.test(id) : null }];
  });
  return { models, next: typeof b.nextPageToken === 'string' && b.nextPageToken ? b.nextPageToken : null };
}

export function parseXaiModels(body: unknown): DiscoveredModel[] {
  const b = rec(body);
  return (Array.isArray(b.models) ? b.models : Array.isArray(b.data) ? b.data : []).flatMap((raw): DiscoveredModel[] => {
    const m = rec(raw);
    if (typeof m.id !== 'string' || !m.id) return [];
    const efforts = strs(rec(m.capabilities).reasoning_effort);
    const inPerM = num(m.prompt_text_token_price);
    const outPerM = num(m.completion_text_token_price);
    const price: CatalogPrice | null = inPerM === null && outPerM === null ? null
      : { inPerM: inPerM === null ? null : inPerM / XAI_UNIT_PER_M, outPerM: outPerM === null ? null : outPerM / XAI_UNIT_PER_M, checkedAt: null };
    return [{ provider: 'xai', id: m.id, local: false, contextTokens: num(m.context_length), toolCalling: null, effort: efforts.length ? efforts : null, price }];
  });
}

async function getJson(url: string, headers: Record<string, string>, timeoutMs: number): Promise<unknown> {
  const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`answered ${response.status}`); }
  return response.json();
}

export async function fetchGeminiModels(base: string, key: string, timeoutMs: number, pageSize: number): Promise<DiscoveredModel[]> {
  const out: DiscoveredModel[] = [];
  let token: string | null = null;
  for (let page = 0; page < GEMINI_PAGES; page++) {
    const url = `${base.replace(/\/+$/, '')}/models?pageSize=${pageSize}${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
    const { models, next } = parseGeminiModels(await getJson(url, { 'x-goog-api-key': key }, timeoutMs));
    out.push(...models);
    if (!next) break;
    token = next;
  }
  return out;
}

export async function fetchXaiModels(base: string, key: string, timeoutMs: number): Promise<DiscoveredModel[]> {
  return parseXaiModels(await getJson(`${base.replace(/\/+$/, '')}/language-models`, { authorization: `Bearer ${key}` }, timeoutMs));
}

export interface VendorSnapshot { models: DiscoveredModel[]; problem: string | null; at: string | null }

// What each vendor's own models endpoint last said, kept for the catalog and the runtime pickers; a key is read from the environment, never stored.
export class VendorModels {
  private readonly held = new Map<VendorProvider, VendorSnapshot>();

  cached(): DiscoveredModel[] { return [...this.held.values()].flatMap((h) => h.models); }

  snapshot(provider: VendorProvider): VendorSnapshot { return this.held.get(provider) ?? { models: [], problem: null, at: null }; }

  async refresh(provider: VendorProvider, config: Config, env: NodeJS.ProcessEnv = process.env): Promise<VendorSnapshot> {
    const keyEnv = provider === 'gemini' ? config.geminiKeyEnv : config.xaiKeyEnv;
    const key = env[keyEnv];
    if (!key) {
      const none: VendorSnapshot = { models: [], problem: `${keyEnv} is not set, so ${provider === 'gemini' ? 'Google' : 'xAI'} was not asked which models it serves.`, at: null };
      this.held.set(provider, none);
      return none;
    }
    let snap: VendorSnapshot;
    try {
      const models = provider === 'gemini'
        ? await fetchGeminiModels(config.geminiApiBase, key, config.probeTimeoutMs, Math.min(config.providerModelLimit, 1000))
        : await fetchXaiModels(config.xaiApiBase, key, config.probeTimeoutMs);
      snap = { models, problem: null, at: new Date().toISOString() };
    } catch (e) {
      const error = e as Error & { cause?: Error };
      snap = { models: [], problem: redactSecrets(`The ${provider} models endpoint ${error.name === 'TimeoutError' ? 'did not answer in time' : error.cause?.message ?? error.message}`.split(key).join('•••')).text, at: new Date().toISOString() };
    }
    this.held.set(provider, snap);
    return snap;
  }
}

export const vendorModels = new VendorModels();

export const isAgentModel = (id: string): boolean => !NOT_AGENT.test(id);
