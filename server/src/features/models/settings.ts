import path from 'node:path';
import { MODEL_ADAPTERS, PROVIDER_PROTOCOLS, MODEL_DIARIZE, type ModelAdapter, type ModelDiarize, type ModelCategory, type ModelSettings, type ProviderDefinition, type ProviderProtocol } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf } from '../../shared/place.ts';
import type { Store } from '../../shared/store.ts';
import { openAiBase, type ApiProviders, type ProviderFields } from '../api-providers/index.ts';
import { ADAPTERS } from './adapters/index.ts';
import { runtimeOf } from './adapters/subscription.ts';

const FILE = 'models.json';
const BEFORE_PROVIDERS = 'models.before-providers.json';
const SOURCE = ['adapter', 'url', 'keyEnv'] as const;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MIGRATED = 'Made from the address saved on the Models screen.';
const MIME = /^[a-z0-9][\w.+-]*\/[\w.+-]+$/i;
interface Consent { at: string; host: string }
interface Saved { settings: Partial<Record<ModelCategory, Partial<ModelSettings>>>; consent: Partial<Record<ModelCategory, Consent>> }

// Anthropic serves the OpenAI chat shape under /v1, so its provider goes through that adapter.
export const adapterOf = (protocol: ProviderProtocol): ModelAdapter | null => (protocol === 'anthropic-compatible' ? 'openai-compatible' : protocol);
// Anthropic has no embeddings or audio endpoint, though its chat shape goes through the OpenAI adapter that has them.
const UNSERVED: Partial<Record<ProviderProtocol, ModelCategory[]>> = { 'anthropic-compatible': ['embeddings', 'transcription'] };
export const protocolsFor = (category: ModelCategory): ProviderProtocol[] => PROVIDER_PROTOCOLS.filter((p) => { const a = adapterOf(p); return a !== null && ADAPTERS[a].build[category] !== undefined && !UNSERVED[p]?.includes(category); });
const trimmed = (url: string) => url.replace(/\/+$/, '');

// What the person set here, over the ACC_MODEL_* defaults. A key is never stored here, only the name of the variable holding
// it; a category on a registry provider takes its adapter, address and key from that provider.
export class ModelSettingsStore {
  private readonly config: Config;
  private readonly store: Store;
  private readonly providers: ApiProviders;
  private saved: Saved;
  private own = 0;

  constructor(config: Config, store: Store, providers: ApiProviders) {
    this.config = config;
    this.store = store;
    this.providers = providers;
    this.saved = this.load();
    this.migrate();
  }

  // Both only grow, so the sum changes whenever either does.
  get revision(): number { return this.own + this.providers.registry.revision; }

  // undefined: the category names no provider; null: it names one that is gone.
  provider(category: ModelCategory): ProviderDefinition | null | undefined {
    const id = this.saved.settings[category]?.providerId;
    return id ? this.providers.registry.get(id) ?? null : undefined;
  }

  effective(category: ModelCategory): ModelSettings {
    const s = { ...this.config.modelServices[category], ...this.saved.settings[category] };
    const p = this.provider(category);
    if (p === undefined) return s;
    if (p === null) return { ...s, adapter: null, url: '', keyEnv: '' };
    const adapter = protocolsFor(category).includes(p.protocol) ? adapterOf(p.protocol) : null;
    return { ...s, adapter, url: adapter === 'openai-compatible' ? openAiBase(p.protocol, p.baseUrl) : p.baseUrl, keyEnv: p.key.kind === 'env' ? p.key.name : '' };
  }

  overridden(category: ModelCategory): (keyof ModelSettings)[] {
    return Object.keys(this.saved.settings[category] ?? {}) as (keyof ModelSettings)[];
  }

  // Consent belongs to a host: pointing the service somewhere else asks again. On a registry provider, one consent
  // covers every category that uses it.
  consent(category: ModelCategory): string | null {
    const p = this.provider(category);
    if (p) return this.providers.registry.consent(p.id);
    const given = this.saved.consent[category];
    return given && given.host === hostOf(this.effective(category).url) ? given.at : null;
  }

  grant(category: ModelCategory, host: string): void {
    const p = this.provider(category);
    if (p) return this.providers.registry.grant(p.id);
    this.write({ ...this.saved, consent: { ...this.saved.consent, [category]: { at: new Date().toISOString(), host } } });
  }

  revoke(category: ModelCategory): void {
    const p = this.provider(category);
    if (p) return this.providers.registry.revoke(p.id);
    const { [category]: _, ...rest } = this.saved.consent;
    this.write({ ...this.saved, consent: rest });
  }

  // null for a field returns it to its environment default.
  save(category: ModelCategory, body: Record<string, unknown>): (keyof ModelSettings)[] {
    const unknown = Object.keys(body).filter((k) => !(k in this.config.modelServices[category]));
    if (unknown.length) throw new HttpError(`Unknown setting: ${unknown.join(', ')}.`);
    const next: Partial<ModelSettings> = { ...this.saved.settings[category] };
    const set = <K extends keyof ModelSettings>(key: K, value: unknown, parse: (v: unknown) => ModelSettings[K]) => {
      if (value === undefined) return;
      if (value === null) delete next[key];
      else next[key] = parse(value);
    };
    set('providerId', body.providerId, (v) => this.providerId(category, v));
    set('adapter', body.adapter, (v) => this.adapter(category, v));
    set('url', body.url, (v) => this.url(v));
    set('model', body.model, (v) => this.text(v, 'model'));
    set('keyEnv', body.keyEnv, (v) => this.envName(v));
    set('dimensions', body.dimensions, (v) => this.dimensions(v));
    set('accepts', body.accepts, (v) => this.accepts(v));
    set('enabled', body.enabled, (v) => { if (typeof v !== 'boolean') throw new HttpError('enabled must be true or false.'); return v; });
    set('sample', body.sample, (v) => this.sample(v));
    set('diarize', body.diarize, (v) => this.diarize(category, v));
    set('queryPrefix', body.queryPrefix, (v) => this.text(v, 'queryPrefix'));
    // A model name belongs to the provider it was picked from; another provider starts without one.
    if (body.model === undefined && body.providerId !== undefined && next.providerId !== this.saved.settings[category]?.providerId) delete next.model;
    // A provider supplies these, so values typed earlier would only mislead.
    if (next.providerId) for (const key of SOURCE) delete next[key];
    this.write({ ...this.saved, settings: { ...this.saved.settings, [category]: next } });
    return Object.keys(body) as (keyof ModelSettings)[];
  }

  private providerId(category: ModelCategory, v: unknown): string {
    if (typeof v !== 'string') throw new HttpError('providerId must be text.');
    if (!v) return v;
    const p = this.providers.registry.get(v);
    if (!p) throw new HttpError('No such provider.');
    if (!protocolsFor(category).includes(p.protocol)) throw new HttpError(`${p.label} speaks ${p.protocol}, which does not serve ${category}. Choose a provider that does.`);
    return v;
  }

  private adapter(category: ModelCategory, v: unknown): ModelAdapter {
    if (typeof v !== 'string' || !(MODEL_ADAPTERS as readonly string[]).includes(v)) throw new HttpError(`adapter must be one of ${MODEL_ADAPTERS.join(', ')}.`);
    if (!ADAPTERS[v as ModelAdapter].build[category]) throw new HttpError(`${v} does not serve ${category}.`);
    return v as ModelAdapter;
  }

  private text(v: unknown, name: string): string {
    if (typeof v !== 'string') throw new HttpError(`${name} must be text.`);
    if (v.length > this.config.modelFieldChars) throw new HttpError(`${name} is longer than ${this.config.modelFieldChars} characters.`);
    return v.trim();
  }

  private url(v: unknown): string {
    const url = this.text(v, 'url');
    if (url === '' || runtimeOf(url)) return url;
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new HttpError('url must be a full address such as http://localhost:port.'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new HttpError('url must start with http:// or https://.');
    if (parsed.username || parsed.password) throw new HttpError('Put the key in an environment variable, not in the url.');
    return url;
  }

  private envName(v: unknown): string {
    const name = this.text(v, 'keyEnv');
    if (name && !ENV_NAME.test(name)) throw new HttpError('keyEnv is the name of an environment variable (letters, digits, underscores), not the key itself.');
    return name;
  }

  private dimensions(v: unknown): number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new HttpError('dimensions must be a whole number above zero.');
    return v;
  }

  private accepts(v: unknown): string[] {
    if (!Array.isArray(v) || !v.every((m) => typeof m === 'string' && MIME.test(m.trim()))) throw new HttpError('accepts must be a list of file types such as image/png.');
    return [...new Set(v.map((m: string) => m.trim().toLowerCase()))];
  }

  private diarize(category: ModelCategory, v: unknown): ModelDiarize {
    if (typeof v !== 'string' || !(MODEL_DIARIZE as readonly string[]).includes(v)) throw new HttpError(`diarize must be one of ${MODEL_DIARIZE.join(', ')}.`);
    if (v !== 'off' && category !== 'transcription') throw new HttpError(`${category} has no speaker labels.`);
    return v as ModelDiarize;
  }

  private sample(v: unknown): string {
    const file = this.text(v, 'sample');
    if (file && !path.isAbsolute(file)) throw new HttpError('sample must be a full path to a file.');
    return file;
  }

  private load(): Saved {
    const empty: Saved = { settings: {}, consent: {} };
    try {
      const raw = this.store.readJson<Partial<Saved>>(FILE, empty);
      return { settings: raw.settings ?? {}, consent: raw.consent ?? {} };
    } catch {
      // An unreadable file is set aside, never overwritten.
      try { this.store.quarantine(FILE); } catch { }
      return empty;
    }
  }

  // An address saved here before the registry becomes a provider, once: identical adapter, address and key share one,
  // and the file as it was is kept beside it. Consent moves only when every category in the group gave it for that host,
  // so no category gains consent it never had. A provider this made earlier is reused, so a crash before models.json is
  // written does not add it twice. Environment defaults stay environment defaults.
  private migrate(): void {
    const groups = new Map<string, { fields: ProviderFields; categories: ModelCategory[] }>();
    for (const category of Object.keys(this.saved.settings) as ModelCategory[]) {
      const own = this.saved.settings[category];
      if (!own?.url || own.providerId) continue;
      const s = this.effective(category);
      if (!s.adapter || s.adapter === 'subscription' || !hostOf(s.url)) continue;
      const key = [s.adapter, trimmed(s.url), s.keyEnv].join('|');
      const group = groups.get(key) ?? { categories: [], fields: {
        label: `${hostOf(s.url)} (${s.adapter})`, protocol: s.adapter, baseUrl: trimmed(s.url),
        key: s.keyEnv ? { kind: 'env', name: s.keyEnv } : { kind: 'none' }, notes: MIGRATED,
      } };
      group.categories.push(category);
      groups.set(key, group);
    }
    if (!groups.size) return;
    try { if (this.store.readJson<unknown>(BEFORE_PROVIDERS, null) === null) this.store.writeJson(BEFORE_PROVIDERS, this.saved); } catch { return; }
    const settings = { ...this.saved.settings };
    let moved = false;
    for (const { fields, categories } of groups.values()) {
      const same = (p: ProviderDefinition) => p.notes === MIGRATED && p.protocol === fields.protocol && p.baseUrl === fields.baseUrl && JSON.stringify(p.key) === JSON.stringify(fields.key);
      let id: string;
      try { id = (this.providers.registry.list().find(same) ?? this.providers.registry.add(fields)).id; } catch { continue; }
      const host = hostOf(fields.baseUrl);
      const given = categories.map((c) => this.saved.consent[c]);
      if (!this.providers.registry.consent(id) && given.every((g) => g?.host === host)) {
        this.providers.registry.grant(id, given.map((g) => g!.at).sort()[0]);
      }
      for (const category of categories) {
        const { adapter: _a, url: _u, keyEnv: _k, ...rest } = settings[category]!;
        settings[category] = { ...rest, providerId: id };
      }
      moved = true;
    }
    if (moved) this.write({ ...this.saved, settings });
  }

  private write(next: Saved): void {
    this.store.writeJson(FILE, next);
    this.saved = next;
    this.own++;
  }
}
