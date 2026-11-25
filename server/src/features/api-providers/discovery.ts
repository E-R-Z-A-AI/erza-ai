import type { ModelHealth, ProviderDefinition, ProviderModelsResponse, ProviderProtocol } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { hostOf } from '../../shared/place.ts';
import { redactSecrets } from '../../shared/redact.ts';

// OpenAI-compatible: GET {base}/models → data[].id. Ollama: GET /api/tags → models[].name (docs.ollama.com/api/tags).
// Anthropic: GET /v1/models → data[].id, paged by after_id (platform.claude.com/docs/en/api/models-list). whisper.cpp lists none.
// System One: TypeSafe answers GET /v1/models; laya-serve has no such route and answers 404 (see listsNone).
export function modelsRequest(protocol: ProviderProtocol, baseUrl: string, key: string | undefined, config: Config): { url: string; headers: Record<string, string> } | null {
  const base = baseUrl.replace(/\/+$/, '');
  if (protocol === 'whisper-cpp') return null;
  if (protocol === 'anthropic-compatible') {
    return { url: `${base}/v1/models?limit=${config.providerModelLimit}`, headers: { 'anthropic-version': config.providerAnthropicVersion, ...(key ? { 'x-api-key': key } : {}) } };
  }
  if (protocol === 'systemone') return { url: `${base}/v1/models`, headers: key ? { authorization: `Bearer ${key}` } : {} };
  return { url: `${base}${protocol === 'ollama' ? '/api/tags' : '/models'}`, headers: key ? { authorization: `Bearer ${key}` } : {} };
}

export function parseModels(protocol: ProviderProtocol, body: unknown, limit: number): string[] {
  const list = (value: unknown, field: string): string[] => (Array.isArray(value) ? value.map((m) => (m && typeof m === 'object' ? (m as Record<string, unknown>)[field] : undefined)).filter((v): v is string => typeof v === 'string' && v.length > 0) : []);
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const ids = protocol === 'ollama' ? list(b.models, 'name')
    : protocol === 'systemone' ? [...list(b.data, 'id'), ...list(b.models, 'id'), ...list(b.models, 'name'), ...(Array.isArray(b.models) ? b.models.filter((m): m is string => typeof m === 'string') : [])]
    : list(b.data, 'id');
  return [...new Set(ids)].sort().slice(0, limit);
}

// A System One server that answers but keeps no model list (laya-serve) is up, not broken; the category test sends a real question.
export const listsNone = (protocol: ProviderProtocol, status: number): boolean => protocol === 'systemone' && status === 404;

export const hide = (text: string, key: string | undefined): string => redactSecrets(key ? text.split(key).join('•••') : text).text;

interface Held { models: string[]; at: string; problem: string | null; ms: number }

// What each provider says it serves, kept for a while; Test asks again.
export class ModelDiscovery {
  private readonly config: Config;
  private readonly held = new Map<string, Held>();

  constructor(config: Config) { this.config = config; }

  cached(id: string): ProviderModelsResponse | null {
    const h = this.held.get(id);
    return h ? { models: h.models, at: h.at, problem: h.problem } : null;
  }

  fresh(id: string): boolean {
    const h = this.held.get(id);
    return !!h && Date.now() - h.ms < this.config.providerModelsCacheMs;
  }

  health(id: string): ModelHealth {
    const h = this.held.get(id);
    if (!h) return { state: 'not-tested', at: null, detail: 'Not tested since ERZA started.' };
    return h.problem ? { state: 'failed', at: h.at, detail: h.problem } : { state: 'ok', at: h.at, detail: `Answered with ${h.models.length} model${h.models.length === 1 ? '' : 's'}.` };
  }

  forget(id: string): void { this.held.delete(id); }

  async list(p: ProviderDefinition, key: string | undefined): Promise<ProviderModelsResponse> {
    const host = hostOf(p.baseUrl) ?? p.baseUrl;
    const request = modelsRequest(p.protocol, p.baseUrl, key, this.config);
    let models: string[] = [];
    let problem: string | null = null;
    try {
      const url = request?.url ?? `${p.baseUrl.replace(/\/+$/, '')}/`;
      const response = await fetch(url, { headers: request?.headers ?? {}, ...(key ? { redirect: 'manual' as const } : {}), signal: AbortSignal.timeout(this.config.providerProbeTimeoutMs) });
      if (listsNone(p.protocol, response.status)) await response.body?.cancel();
      else if (!response.ok) {
        const text = (await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, this.config.auditDetailChars);
        problem = `${host} answered ${response.status}${text ? `: ${text}` : ''}`;
      } else if (request) models = parseModels(p.protocol, await response.json(), this.config.providerModelLimit);
      else await response.body?.cancel();
    } catch (e) {
      const error = e as Error & { cause?: Error };
      problem = error.name === 'TimeoutError' ? `${host} did not answer within ${this.config.providerProbeTimeoutMs} ms.` : `${host} could not be reached: ${error.cause?.message ?? error.message}`;
    }
    const held: Held = { models, at: new Date().toISOString(), problem: problem && hide(problem, key), ms: Date.now() };
    this.held.set(p.id, held);
    return { models: held.models, at: held.at, problem: held.problem };
  }
}
