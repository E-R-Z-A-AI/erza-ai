import { MODEL_CATEGORIES, SUBSCRIPTION_RUNTIMES, type ModelCategory, type ModelHealth, type ModelSettings, type SubscriptionRuntime } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import type { Store } from '../../shared/store.ts';
import { ApiProviders, type ProviderReference } from '../api-providers/index.ts';
import { ADAPTERS, type ServiceOf } from './adapters/index.ts';
import { CLI_LABEL } from './adapters/cli.ts';
import { runtimeOf } from './adapters/subscription.ts';
import { CATEGORIES } from './categories.ts';
import { createGateway } from './gateway.ts';
import { Meter } from './meter.ts';
import { ModelSettingsStore } from './settings.ts';
import type { ChatService, DecisionService, EmbeddingService, OcrService, Transcriber } from './types.ts';
import { ChatWarmup } from './warmup.ts';

export interface ModelStatus { settings: ModelSettings; cloud: boolean; host: string | null; consent: string | null; keyPresent: boolean; problem: string | null }

const TITLE: Record<ModelCategory, string> = { embeddings: 'Embeddings', transcription: 'Transcription', ocr: 'OCR', chat: 'Chat', decisions: 'Decisions' };

// Builds each category's service from the effective settings, and keeps it until those change.
export class ModelServices {
  readonly settings: ModelSettingsStore;
  readonly meter: Meter;
  readonly providers: ApiProviders;
  private readonly config: Config;
  private readonly cache = new Map<ModelCategory, unknown>();
  private revision = -1;
  private readonly seen = new Map<ModelCategory, string>();
  readonly warmup: ChatWarmup;
  // Installed and signed in now; set once the runtimes' account reads exist.
  subscriptionReady: (runtime: SubscriptionRuntime) => boolean = () => false;

  constructor(config: Config, store: Store, audit: Audit, providers: ApiProviders = new ApiProviders(config, store)) {
    this.config = config;
    this.providers = providers;
    this.settings = new ModelSettingsStore(config, store, providers);
    this.meter = new Meter(config, store, audit);
    this.warmup = new ChatWarmup({ config, settings: () => this.settings.effective('chat'), chat: () => this.chat() });
  }

  subscriptions(): SubscriptionRuntime[] { return SUBSCRIPTION_RUNTIMES.filter((r) => this.subscriptionReady(r)); }

  embeddings(): EmbeddingService | null { return this.service('embeddings'); }
  transcriber(): Transcriber | null { return this.service('transcription'); }
  ocr(): OcrService | null { return this.service('ocr'); }
  chat(): ChatService | null { return this.service('chat'); }
  decisions(): DecisionService | null { return this.service('decisions'); }

  // A chat service outside the Models screen, for a caller that carries its own consent (the ladder's paid rung); still metered.
  chatFrom(s: Pick<ModelSettings, 'adapter' | 'url' | 'model' | 'keyEnv'>): ChatService | null {
    const make = s.adapter ? ADAPTERS[s.adapter].build.chat : undefined;
    if (!make || !hostOf(s.url) || !s.model || (s.keyEnv && !process.env[s.keyEnv])) return null;
    const full: ModelSettings = { ...this.config.modelServices.chat, ...s, providerId: '' };
    return make(createGateway('chat', full, this.config, this.meter, async () => (s.keyEnv ? process.env[s.keyEnv] : undefined)));
  }

  status(category: ModelCategory): ModelStatus {
    const settings = this.settings.effective(category);
    this.forgetStaleHealth(category, settings);
    const host = hostOf(settings.url);
    const cloud = host !== null && !isLocal(settings.url);
    const consent = cloud ? this.settings.consent(category) : null;
    const provider = this.settings.provider(category);
    const keyPresent = provider ? provider.key.kind === 'none' || ['env-set', 'stored'].includes(this.providers.keyState(provider)) : !settings.keyEnv || !!process.env[settings.keyEnv];
    return { settings, cloud, host, consent, keyPresent, problem: this.problem(category, settings, { cloud, host, consent, keyPresent }) };
  }

  // For the provider list: which registry provider each category uses, or the address it carries itself.
  references(): ProviderReference[] {
    return MODEL_CATEGORIES.flatMap((category): ProviderReference[] => {
      const use = { kind: 'category' as const, id: category, label: TITLE[category] };
      const s = this.settings.effective(category);
      if (s.providerId) return [{ use, providerId: s.providerId }];
      if (!s.adapter || s.adapter === 'subscription' || !hostOf(s.url)) return [];
      const origin = this.settings.overridden(category).includes('url') ? 'inline' : 'environment';
      return [{ use, providerId: '', implicit: { origin, protocol: s.adapter, baseUrl: s.url, keyEnv: s.keyEnv } }];
    });
  }

  async test(category: ModelCategory): Promise<ModelHealth> {
    const { settings, problem } = this.status(category);
    const service = this.service(category);
    if (problem || !service || !settings.adapter) throw new HttpError(problem ?? 'This service is not ready.', 409);
    const gateway = this.gateway(category, settings);
    const probe = ADAPTERS[settings.adapter].probe;
    const reach = () => this.reach(category, settings, () => gateway.reach(probe));
    const detail = await CATEGORIES[category].test(service as never, settings, reach).catch((e: Error) => e);
    const health: ModelHealth = detail instanceof Error
      ? { state: 'failed', at: new Date().toISOString(), detail: detail.message }
      : { state: 'ok', at: new Date().toISOString(), detail };
    this.meter.setHealth(category, health);
    return health;
  }

  // A registry provider is asked for its model list, which also proves the key and that the chosen model is one it serves.
  private async reach(category: ModelCategory, settings: ModelSettings, probe: () => Promise<void>): Promise<void> {
    const provider = this.settings.provider(category);
    if (!provider) return probe();
    const listed = await this.providers.models(provider.id, true);
    if (listed.problem) throw new Error(listed.problem);
    if (settings.model && listed.models.length && !listed.models.includes(settings.model)) throw new Error(`${provider.label} does not list the model ${settings.model}; choose one it serves.`);
  }

  // A test result describes the setup it ran against: another model, address or provider starts untested.
  private forgetStaleHealth(category: ModelCategory, s: ModelSettings): void {
    const signature = [s.providerId, s.adapter, s.url, s.model, s.dimensions].join('|');
    const before = this.seen.get(category);
    this.seen.set(category, signature);
    if (before !== undefined && before !== signature) this.meter.clearHealth(category);
  }

  // Loads the chat model ahead of the first routing call, starting Ollama first when it is installed here but not running.
  prewarm(): Promise<void> { return this.warmup.start(); }

  private gateway(category: ModelCategory, settings: ModelSettings) {
    const provider = this.settings.provider(category);
    const key = provider ? () => this.providers.key(provider) : async () => (settings.keyEnv ? process.env[settings.keyEnv] : undefined);
    return createGateway(category, settings, this.config, this.meter, key);
  }

  private service<C extends ModelCategory>(category: C): ServiceOf[C] | null {
    if (this.revision !== this.settings.revision) {
      this.cache.clear();
      this.revision = this.settings.revision;
    }
    // A subscription's sign-in is read in the background after start, so one not ready yet is asked again.
    const stale = this.cache.get(category) === null && this.settings.effective(category).adapter === 'subscription';
    if (!this.cache.has(category) || stale) this.cache.set(category, this.build(category));
    return this.cache.get(category) as ServiceOf[C] | null;
  }

  private build<C extends ModelCategory>(category: C): ServiceOf[C] | null {
    const { settings, problem } = this.status(category);
    const make = settings.adapter ? ADAPTERS[settings.adapter].build[category] : undefined;
    if (problem || !make) return null;
    return make(this.gateway(category, settings));
  }

  private problem(category: ModelCategory, s: ModelSettings, at: Omit<ModelStatus, 'settings' | 'problem'>): string | null {
    const provider = this.settings.provider(category);
    if (provider === null) return 'The model service this used was removed: choose another.';
    if (provider && !s.adapter) return `${provider.label} speaks ${provider.protocol}, which does not serve ${category}.`;
    if (!s.adapter) return 'Not configured: choose a model service for it.';
    if (!ADAPTERS[s.adapter].build[category]) return `${s.adapter} does not serve ${category}.`;
    if (s.adapter === 'subscription') {
      const runtime = runtimeOf(s.url);
      if (!runtime) return 'Choose the Claude or Codex subscription to use.';
      if (!this.subscriptionReady(runtime)) return `${CLI_LABEL[runtime]} is not installed or not signed in on this computer. Sign in to it in a terminal, then come back.`;
    }
    if (!s.url || !at.host) return 'Set the base URL.';
    if (ADAPTERS[s.adapter].needsModel && !s.model) return 'Set the model name your model service uses.';
    if (!at.keyPresent) return provider?.key.kind === 'stored' ? `The key stored for ${provider.label} is missing; store it again.` : `The environment variable ${s.keyEnv} is not set.`;
    const needs = CATEGORIES[category].needs(s);
    if (needs) return needs;
    if (!s.enabled) return 'Turned off.';
    if (at.cloud && !at.consent) return `Waiting for your consent to send data to ${at.host}.`;
    return null;
  }
}
