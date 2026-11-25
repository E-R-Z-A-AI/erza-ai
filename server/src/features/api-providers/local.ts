import type { LocalModel, LocalServer, ProviderDefinition, ProviderPreset, ProviderProtocol } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { isLocal } from '../../shared/place.ts';
import { listsNone, modelsRequest, parseModels } from './discovery.ts';

const trimmed = (url: string) => url.replace(/\/+$/, '');

// Ollama's /api/tags gives size and capabilities (docs.ollama.com/api/tags); an OpenAI-compatible list gives ids only.
function ollamaModels(body: unknown, limit: number): LocalModel[] {
  const list = (body as { models?: unknown })?.models;
  if (!Array.isArray(list)) return [];
  return list.flatMap((m: { name?: unknown; size?: unknown; capabilities?: unknown }): LocalModel[] => {
    if (typeof m?.name !== 'string' || !m.name) return [];
    const caps = Array.isArray(m.capabilities) ? m.capabilities.filter((c): c is string => typeof c === 'string') : null;
    return [{ id: m.name, bytes: typeof m.size === 'number' ? m.size : null, tools: caps ? caps.includes('tools') : null, chat: caps ? caps.includes('completion') : true }];
  }).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit);
}

async function ask(protocol: ProviderProtocol, baseUrl: string, config: Config): Promise<Pick<LocalServer, 'running' | 'problem' | 'models'>> {
  // A server that lists no models (whisper.cpp) is up when its address answers at all.
  const listing = modelsRequest(protocol, baseUrl, undefined, config);
  const request = listing ?? { url: `${trimmed(baseUrl)}/`, headers: {} };
  try {
    const response = await fetch(request.url, { headers: request.headers, signal: AbortSignal.timeout(config.providerDetectTimeoutMs) });
    if (!listing) { await response.body?.cancel(); return { running: true, problem: null, models: [] }; }
    if (listsNone(protocol, response.status)) { await response.body?.cancel(); return { running: true, problem: null, models: [] }; }
    if (!response.ok) { await response.body?.cancel(); return { running: true, problem: `It answered ${response.status} when asked for its models.`, models: [] }; }
    const body: unknown = await response.json();
    const models = protocol === 'ollama' ? ollamaModels(body, config.providerModelLimit) : parseModels(protocol, body, config.providerModelLimit).map((id) => ({ id, bytes: null, tools: null, chat: true }));
    return { running: true, problem: null, models };
  } catch (e) {
    return { running: false, problem: (e as Error).name === 'TimeoutError' ? `No answer within ${config.providerDetectTimeoutMs} ms.` : 'Nothing answers at this address.', models: [] };
  }
}

// The servers on this computer that speak one of the protocols: the person's own entries first, then each preset's usual
// address that no entry already covers. Only loopback addresses are ever asked, and no key is sent.
export async function detectLocal(providers: ProviderDefinition[], presets: ProviderPreset[], protocols: readonly ProviderProtocol[], config: Config): Promise<LocalServer[]> {
  const fits = (p: { protocol: ProviderProtocol; baseUrl: string }) => protocols.includes(p.protocol) && isLocal(p.baseUrl);
  const presetOf = (baseUrl: string, protocol: ProviderProtocol) => presets.find((x) => x.protocol === protocol && trimmed(x.baseUrl) === trimmed(baseUrl)) ?? null;
  const own = providers.filter(fits).map((p) => ({ label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, providerId: p.id as string | null, preset: presetOf(p.baseUrl, p.protocol) }));
  const usual = presets.filter((x) => fits(x) && !own.some((p) => trimmed(p.baseUrl) === trimmed(x.baseUrl))).map((x) => ({ label: x.label, protocol: x.protocol, baseUrl: x.baseUrl, providerId: null, preset: x }));
  return Promise.all([...own, ...usual].map(async (s) => ({ ...s, ...(await ask(s.protocol, s.baseUrl, config)) })));
}
