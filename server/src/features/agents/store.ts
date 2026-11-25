import { randomUUID } from 'node:crypto';
import { AGENT_RUNTIMES, type AgentProfileDefinition, type AgentRuntime, type AgentRuntimeEndpoint, type ProviderDefinition } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { MODEL_ID, MODEL_ID_HINT } from '../../shared/text.ts';

const FILE = 'agent-profiles.json';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type ProfileFields = Omit<AgentProfileDefinition, 'id'>;
export type ProviderLookup = (id: string) => ProviderDefinition | undefined;

// Claude Code sends its own credentials unless the endpoint has a key of its own; Codex must name the model it asks for.
export const RUNTIME_ENDPOINT: Record<AgentRuntime, AgentRuntimeEndpoint | null> = {
  claude: {
    protocols: ['anthropic-compatible'], keyRequired: true, modelRequired: false,
    hint: 'An Anthropic-compatible gateway; Claude Code sends its requests there.', modelHint: "Leave empty for the runtime's default.",
    keyHint: 'Required: its value is sent to the endpoint instead of your Anthropic key.',
  },
  codex: {
    protocols: ['openai-compatible', 'ollama'], keyRequired: false, modelRequired: true,
    hint: 'An OpenAI Responses-compatible server, e.g. http://127.0.0.1:11434/v1 for Ollama.', modelHint: 'The model as the server names it, e.g. an Ollama tag.',
    keyHint: 'Name only; a local server needs none.',
  },
  gemini: null,
  agy: null,
  grok: null,
  acp: null,
};

function checkProvider(p: ProviderDefinition | undefined, runtime: AgentRuntime): void {
  if (!p) throw new HttpError('No such provider.');
  const endpoint = RUNTIME_ENDPOINT[runtime];
  if (!endpoint) throw new HttpError(`A ${runtime} profile starts a command and uses no provider.`);
  if (!endpoint.protocols.includes(p.protocol)) throw new HttpError(`This runtime needs a provider that speaks ${endpoint.protocols.join(' or ')}; ${p.label} speaks ${p.protocol}.`);
  if (endpoint.keyRequired && p.key.kind === 'none') throw new HttpError(`Without its own key, the runtime would send your own credentials to ${p.label}; give the provider a key.`);
}

// Everything a person may set, checked as it arrives: a command and its arguments are started on this computer.
// provider: checks a named provider exists and suits the runtime; loading saved profiles skips it.
export function validProfile(raw: Record<string, unknown>, config: Config, provider?: ProviderLookup): ProfileFields {
  const limit = config.agentFieldChars;
  const str = (key: string, required = false): string => {
    const v = raw[key] ?? '';
    if (typeof v !== 'string') throw new HttpError(`${key} must be text.`);
    const t = v.trim();
    if (required && !t) throw new HttpError(`${key} is required.`);
    if (t.length > limit) throw new HttpError(`${key} is longer than ${limit} characters.`);
    return t;
  };
  const names = (key: string): string[] => {
    const v = raw[key] ?? [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new HttpError(`${key} must be a list of text.`);
    return v.map((x) => x.trim()).filter(Boolean);
  };
  const runtime = raw.runtime as AgentRuntime;
  if (!AGENT_RUNTIMES.includes(runtime)) throw new HttpError(`runtime must be one of ${AGENT_RUNTIMES.join(', ')}.`);
  if (runtime !== 'acp' && RUNTIME_ENDPOINT[runtime] === null) throw new HttpError(`${runtime} is a runtime of its own with its models listed for it; a profile of your own is for claude, codex or an ACP program.`);
  const label = str('label', true);
  const description = str('description');
  const model = str('model') || null;
  if (model && !MODEL_ID.test(model)) throw new HttpError(MODEL_ID_HINT);
  const keyEnv = str('keyEnv');
  const envNames = names('envNames');
  for (const n of [keyEnv, ...envNames].filter(Boolean)) if (!ENV_NAME.test(n)) throw new HttpError(`'${n}' is not an environment variable name; give the name only, never its value.`);
  if (runtime === 'acp') {
    const command = str('command', true);
    const args = names('args');
    if (args.some((a) => a.length > limit)) throw new HttpError(`Each argument must be at most ${limit} characters.`);
    return { label, runtime, model: null, description, providerId: '', baseUrl: '', keyEnv: '', command, args, envNames };
  }
  const providerId = str('providerId');
  if (providerId) {
    if (provider) checkProvider(provider(providerId), runtime);
    if (runtime === 'codex' && !model) throw new HttpError('A Codex profile on a provider needs the model to ask that provider for.');
    return { label, runtime, model, description, providerId, baseUrl: '', keyEnv: '', command: '', args: [], envNames };
  }
  const baseUrl = str('baseUrl');
  if (baseUrl) {
    let url: URL;
    try { url = new URL(baseUrl); } catch { throw new HttpError('baseUrl must be a full http:// or https:// address.'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError('baseUrl must be a full http:// or https:// address.');
    if (url.username || url.password) throw new HttpError('baseUrl must not carry a user name or password; name the variable that holds the key instead.');
    if (runtime === 'codex' && !model) throw new HttpError('A Codex profile with its own endpoint needs the model to ask that server for.');
    // Without its own key, Claude Code would send the person's Anthropic credentials to the other host.
    if (runtime === 'claude' && !keyEnv) throw new HttpError('A Claude profile with its own endpoint needs keyEnv, the variable holding that endpoint\'s key.');
  } else if (keyEnv) throw new HttpError('keyEnv applies only with a baseUrl of the profile\'s own.');
  return { label, runtime, model, description, providerId: '', baseUrl, keyEnv, command: '', args: [], envNames };
}

export class AgentProfileStore {
  private readonly store: Store;
  private readonly config: Config;
  private items: AgentProfileDefinition[];
  readonly recovered: string | null;

  constructor(config: Config, store: Store) {
    this.config = config;
    this.store = store;
    let recovered: string | null = null;
    try {
      const items = store.readJson<{ profiles?: unknown }>(FILE, { profiles: [] }).profiles;
      if (!Array.isArray(items)) throw new Error('not a list');
      // A hand-edited entry that no longer passes is dropped from use, not trusted.
      this.items = items.flatMap((p) => { try { return [{ id: String((p as AgentProfileDefinition).id), ...validProfile(p as Record<string, unknown>, config) }]; } catch { return []; } });
    } catch {
      recovered = store.quarantine(FILE);
      this.items = [];
    }
    this.recovered = recovered;
  }

  list(): AgentProfileDefinition[] { return this.items; }

  get(id: string): AgentProfileDefinition | undefined { return this.items.find((p) => p.id === id); }

  add(fields: ProfileFields): AgentProfileDefinition {
    if (this.items.length >= this.config.agentProfileLimit) throw new HttpError(`At most ${this.config.agentProfileLimit} agent profiles can be added; remove one first.`, 409);
    const p = { id: `agent-${randomUUID()}`, ...fields };
    this.items.push(p);
    this.save();
    return p;
  }

  update(id: string, fields: ProfileFields): AgentProfileDefinition {
    const p = this.get(id);
    if (!p) throw new HttpError('No such agent profile.', 404);
    Object.assign(p, fields);
    this.save();
    return p;
  }

  remove(id: string): AgentProfileDefinition {
    const p = this.get(id);
    if (!p) throw new HttpError('No such agent profile.', 404);
    this.items = this.items.filter((x) => x.id !== id);
    this.save();
    return p;
  }

  private save(): void { this.store.writeJson(FILE, { profiles: this.items }); }
}
