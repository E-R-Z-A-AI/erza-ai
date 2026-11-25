import fs from 'node:fs';
import { PROVIDER_PROTOCOLS, type ProviderDefinition, type ProviderKeyState, type ProviderModelsResponse, type ProviderPreset, type ProviderProtocol, type ProviderUse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import type { Store } from '../../shared/store.ts';
import { ModelDiscovery } from './discovery.ts';
import { keyEnvProblem, ProviderRegistry } from './registry.ts';
import { KeyVault, type DpapiRun } from '../../shared/vault.ts';

// What another feature tells the registry it uses: a registry provider by id, or an address typed on its own.
export interface ProviderReference {
  use: ProviderUse;
  providerId: string;
  implicit?: { origin: 'environment' | 'inline'; protocol: ProviderProtocol; baseUrl: string; keyEnv: string };
}

function loadPresets(file: string): ProviderPreset[] {
  const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(raw)) throw new Error(`${file} must hold a list of presets.`);
  return raw.map((p: ProviderPreset) => {
    if (!p.id || !p.label || !PROVIDER_PROTOCOLS.includes(p.protocol) || !/^https?:\/\//.test(p.baseUrl ?? '')) throw new Error(`${file}: preset '${p.id ?? '?'}' is incomplete.`);
    return { id: p.id, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, docs: p.docs ?? '', keyEnv: p.keyEnv ?? '', start: p.start ?? '', install: p.install ?? '', library: p.library ?? '', keyPage: p.keyPage ?? '', local: isLocal(p.baseUrl) };
  });
}

// The single place API providers live: their details, their keys, what they serve.
export class ApiProviders {
  readonly registry: ProviderRegistry;
  readonly vault: KeyVault;
  readonly discovery: ModelDiscovery;
  readonly presets: ProviderPreset[];
  private readonly config: Config;

  constructor(config: Config, store: Store, dpapi?: DpapiRun) {
    this.config = config;
    this.registry = new ProviderRegistry(config, store);
    this.vault = new KeyVault(config, store, dpapi);
    this.discovery = new ModelDiscovery(config);
    this.presets = loadPresets(config.providerPresetsFile);
  }

  // The one place a provider's key is read: the vault for a stored key, the variable for an env key. Read at call time, never kept.
  async key(p: ProviderDefinition): Promise<string | undefined> {
    if (p.key.kind === 'none') return undefined;
    this.mayReceiveKey(p);
    const key = p.key.kind === 'env' ? process.env[p.key.name] : await this.vault.get(p.id);
    if (!key) throw new HttpError(p.key.kind === 'env' ? `${p.label} has no key. Set ${p.key.name} in the environment ERZA starts with, then restart ERZA.` : `${p.label} has no key: the one stored for it is missing; store it again.`, 409);
    return key;
  }

  async keyOf(providerId: string): Promise<string | undefined> {
    const p = this.registry.get(providerId);
    if (!p) throw new HttpError('The provider this used was removed.', 404);
    return this.key(p);
  }

  // The key goes only to a host the person agreed to, or to a model server on this computer that the configuration names.
  private mayReceiveKey(p: ProviderDefinition): void {
    if (p.key.kind === 'env') { const problem = keyEnvProblem(p.key.name, this.config); if (problem) throw new HttpError(problem, 409); }
    if (isLocal(p.baseUrl)) {
      const origin = new URL(p.baseUrl).host.toLowerCase();
      if (!this.config.providerLocalHosts.includes(origin)) throw new HttpError(`${origin} is on this computer but not in ACC_PROVIDER_LOCAL_HOSTS, so ERZA will not send a key there.`, 409);
    } else if (!this.registry.consent(p.id)) throw new HttpError(`Agree to send requests to ${hostOf(p.baseUrl)} before ERZA sends it the key.`, 409);
  }

  keyState(p: ProviderDefinition): ProviderKeyState {
    if (p.key.kind === 'env') return process.env[p.key.name] ? 'env-set' : 'env-missing';
    return p.key.kind === 'stored' && this.vault.has(p.id) ? 'stored' : 'none';
  }

  // A cloud provider is asked only after consent: even a model list carries the key there.
  async models(id: string, refresh: boolean): Promise<ProviderModelsResponse> {
    const p = this.registry.get(id);
    if (!p) throw new HttpError('No such provider.', 404);
    if (!isLocal(p.baseUrl) && !this.registry.consent(id)) return { models: [], at: null, problem: `Agree to send requests to this provider before ERZA asks it for its models.` };
    if (!refresh && this.discovery.fresh(id)) return this.discovery.cached(id)!;
    return this.discovery.list(p, await this.key(p).catch(() => undefined));
  }
}
