import { randomUUID } from 'node:crypto';
import { PROVIDER_PROTOCOLS, type ProviderDefinition, type ProviderKey, type ProviderProtocol } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf, isMetadataHost } from '../../shared/place.ts';
import type { Store } from '../../shared/store.ts';

const FILE = 'api-providers.json';
interface Consent { at: string; host: string }
type Stored = ProviderDefinition & { consent?: Consent };
export type ProviderFields = Pick<ProviderDefinition, 'label' | 'protocol' | 'baseUrl' | 'key' | 'notes'>;

// A stored key is set only through the vault, never from a definition body.
export function validProvider(raw: Record<string, unknown>, config: Config): ProviderFields {
  const text = (key: string, required = false): string => {
    const v = raw[key] ?? '';
    if (typeof v !== 'string') throw new HttpError(`${key} must be text.`);
    const t = v.trim();
    if (required && !t) throw new HttpError(`${key} is required.`);
    if (t.length > config.modelFieldChars) throw new HttpError(`${key} is longer than ${config.modelFieldChars} characters.`);
    return t;
  };
  const label = text('label', true);
  const protocol = raw.protocol as ProviderProtocol;
  if (!PROVIDER_PROTOCOLS.includes(protocol)) throw new HttpError(`protocol must be one of ${PROVIDER_PROTOCOLS.join(', ')}.`);
  const baseUrl = text('baseUrl', true).replace(/\/+$/, '');
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new HttpError('baseUrl must be a full address such as http://localhost:port.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError('baseUrl must start with http:// or https://.');
  if (url.username || url.password || url.search) throw new HttpError('baseUrl must not carry a user name, password or query; keep the key in the key setting.');
  if (isMetadataHost(baseUrl)) throw new HttpError('baseUrl points at a link-local or metadata address, which no provider uses.');
  return { label, protocol, baseUrl, key: validKey(raw.key, config), notes: text('notes') };
}

export function keyEnvProblem(name: string, config: Config): string | null {
  if (/^(ACC|ERZA)_/i.test(name) || !config.providerKeyEnvPattern.test(name)) return `key.name must be an environment variable that holds a provider key (for example OPENAI_API_KEY); '${name}' is not allowed (pattern ${config.providerKeyEnvPattern.source}).`;
  return null;
}

function validKey(raw: unknown, config: Config): ProviderKey {
  if (raw === undefined || raw === null) return { kind: 'none' };
  const k = raw as { kind?: unknown; name?: unknown };
  if (k.kind === 'none') return { kind: 'none' };
  if (k.kind === 'env') {
    const name = typeof k.name === 'string' ? k.name.trim() : '';
    const problem = keyEnvProblem(name, config);
    if (problem) throw new HttpError(problem);
    return { kind: 'env', name };
  }
  if (k.kind === 'stored') throw new HttpError('A key is stored on this PC through its own request, not with the provider details.');
  throw new HttpError("key.kind must be 'none' or 'env'.");
}

// The API providers the person added, in the data folder. Consent belongs to a host: a new host asks again.
export class ProviderRegistry {
  private readonly config: Config;
  private readonly store: Store;
  private items: Stored[];
  readonly recovered: string | null;
  revision = 0;

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    let recovered: string | null = null;
    try {
      const items = store.readJson<{ providers?: unknown }>(FILE, { providers: [] }).providers;
      if (!Array.isArray(items)) throw new Error('not a list');
      // A hand-edited entry that no longer passes is dropped from use, not trusted.
      this.items = items.flatMap((p: Stored) => {
        try {
          const fields = validProvider({ ...p, key: p.key?.kind === 'stored' ? null : p.key }, config);
          return [{ id: String(p.id), createdAt: String(p.createdAt), ...fields, key: p.key?.kind === 'stored' ? p.key : fields.key, ...(p.consent ? { consent: p.consent } : {}) }];
        } catch { return []; }
      });
    } catch {
      recovered = store.quarantine(FILE);
      this.items = [];
    }
    this.recovered = recovered;
  }

  list(): ProviderDefinition[] { return this.items.map(definition); }

  get(id: string): ProviderDefinition | undefined {
    const p = this.items.find((x) => x.id === id);
    return p && definition(p);
  }

  add(fields: ProviderFields): ProviderDefinition {
    if (this.items.length >= this.config.providerLimit) throw new HttpError(`At most ${this.config.providerLimit} providers can be added; remove one first.`, 409);
    const p: Stored = { id: `provider-${randomUUID()}`, createdAt: new Date().toISOString(), ...fields };
    this.items.push(p);
    this.save();
    return definition(p);
  }

  // A stored key stays unless the body names another kind; the caller removes the ciphertext then.
  update(id: string, fields: ProviderFields, keepStored: boolean): { before: ProviderDefinition; after: ProviderDefinition } {
    const p = this.find(id);
    const before = definition(p);
    const consent = p.consent && hostOf(fields.baseUrl) === p.consent.host ? p.consent : undefined;
    Object.assign(p, fields, keepStored && p.key.kind === 'stored' ? { key: p.key } : {});
    if (consent) p.consent = consent; else delete p.consent;
    this.save();
    return { before, after: definition(p) };
  }

  setKey(id: string, key: ProviderKey): void {
    this.find(id).key = key;
    this.save();
  }

  remove(id: string): ProviderDefinition {
    const p = this.find(id);
    this.items = this.items.filter((x) => x.id !== id);
    this.save();
    return definition(p);
  }

  consent(id: string): string | null {
    const p = this.items.find((x) => x.id === id);
    return p?.consent && p.consent.host === hostOf(p.baseUrl) ? p.consent.at : null;
  }

  grant(id: string, at = new Date().toISOString()): void {
    const p = this.find(id);
    const host = hostOf(p.baseUrl);
    if (!host) throw new HttpError('This provider has no host to agree to.', 409);
    p.consent = { at, host };
    this.save();
  }

  revoke(id: string): void {
    delete this.find(id).consent;
    this.save();
  }

  private find(id: string): Stored {
    const p = this.items.find((x) => x.id === id);
    if (!p) throw new HttpError('No such provider.', 404);
    return p;
  }

  private save(): void {
    this.store.writeJson(FILE, { providers: this.items });
    this.revision++;
  }
}

const definition = ({ consent: _, ...p }: Stored): ProviderDefinition => ({ ...p, key: { ...p.key } });
