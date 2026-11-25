import fs from 'node:fs';
import path from 'node:path';
import { AGENT_RUNTIMES, type AgentProfile, type AgentProfileDefinition, type AgentRuntime, type AgentRuntimeInfo, type LocalServer, type ProviderPreset } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { findOnPath } from '../../shared/executables.ts';
import { HttpError } from '../../shared/http.ts';
import type { Store } from '../../shared/store.ts';
import { hostOf, isLocal } from '../../shared/place.ts';
import { openAiBase, type ProviderReference } from '../api-providers/index.ts';
import type { ModelList, ProviderAdapter, ResolvedProfile } from '../sessions/index.ts';
import { LOCAL_PREFIX, LocalAgents } from './local.ts';
import type { ProbeTarget } from './probe.ts';
import { ProbeLog } from './probes.ts';
import { AgentProfileStore, RUNTIME_ENDPOINT, type ProviderLookup } from './store.ts';

const isRuntime = (id: string): id is AgentRuntime => (AGENT_RUNTIMES as readonly string[]).includes(id);
const missingEnv = (names: string[]) => names.filter((n) => !process.env[n]);
interface Endpoint { baseUrl: string; keyEnv: string; keyProvider?: string }
// The test posts to <address>/responses; a query or fragment would aim that POST at any other path of the server.
const plainAddress = (baseUrl: string) => !/[?#]/.test(baseUrl) && !/\/\/[^/]*@/.test(baseUrl);

// Built-in profiles come from the runtimes and the models they list; custom ones from the data folder.
const programIdentity = (file: string | null): string => { if (!file) return ''; try { return `${file}|${fs.statSync(file).mtimeMs}`; } catch { return file; } };

export class AgentProfiles {
  readonly custom: AgentProfileStore;
  private readonly config: Config;
  private readonly adapters: Map<string, ProviderAdapter>;
  private readonly models = new Map<string, { at: number; program: string; value: Promise<ModelList>; failed: boolean }>();
  private last: { at: number; profiles: AgentProfile[] } | null = null;
  private refreshing: Promise<unknown> | null = null;
  private readonly authFailures = new Map<string, string>();
  readonly provider: ProviderLookup;
  private readonly consent: (providerId: string) => string | null;
  readonly probes: ProbeLog;
  private readonly local: LocalAgents;
  private readonly keyOf: (providerId: string) => Promise<string | undefined>;

  constructor(config: Config, store: Store, adapters: ProviderAdapter[], provider: ProviderLookup = () => undefined, consent: (providerId: string) => string | null = () => null,
    servers: () => Promise<LocalServer[]> = async () => [], presets: ProviderPreset[] = [], keyOf: (providerId: string) => Promise<string | undefined> = async () => undefined) {
    this.keyOf = keyOf;
    this.config = config;
    this.custom = new AgentProfileStore(config, store);
    this.adapters = new Map(adapters.map((a) => [a.descriptor.id, a]));
    this.provider = provider;
    this.consent = consent;
    this.probes = new ProbeLog(store);
    this.local = new LocalAgents(servers, presets, provider, this.probes, () => config.agentLocalCodexHome, config.agentOllamaContext);
  }

  // A cloud provider is sent nothing, not even a model list, before the person agrees to it.
  private needsConsent(def: AgentProfileDefinition): string | null {
    const p = def.providerId ? this.provider(def.providerId) : undefined;
    if (!p || isLocal(p.baseUrl) || this.consent(p.id)) return null;
    return `Consent needed: agree to send requests to ${p.label} on the Models screen before this profile is used.`;
  }

  // Read from the provider each time, so a changed provider reaches every profile on it. null: the provider is gone.
  private endpoint(def: AgentProfileDefinition): Endpoint | null | undefined {
    if (!def.providerId) return def.baseUrl ? { baseUrl: def.baseUrl, keyEnv: def.keyEnv } : undefined;
    const p = this.provider(def.providerId);
    if (!p) return null;
    // Claude Code speaks Anthropic's own API at the bare address; the others speak the OpenAI shape.
    const baseUrl = def.runtime === 'claude' ? p.baseUrl : openAiBase(p.protocol, p.baseUrl);
    return { baseUrl, keyEnv: p.key.kind === 'env' ? p.key.name : '', ...(p.key.kind === 'stored' ? { keyProvider: p.id } : {}) };
  }

  // Where a model test may go: a provider Codex could use (a cloud one only after consent), or a server on this computer
  // not yet added as a provider.
  async probeTarget(providerId: string, baseUrl: string, protocol: string): Promise<ProbeTarget> {
    const endpoint = RUNTIME_ENDPOINT.codex!;
    if (!providerId) {
      if (!isLocal(baseUrl) || !endpoint.protocols.includes(protocol as never)) throw new HttpError('Without a provider, only a model server on this computer can be tested.');
      if (!plainAddress(baseUrl)) throw new HttpError('Give the address of the model server alone, without ? or #.');
      return { baseUrl: openAiBase(protocol, baseUrl), key: undefined };
    }
    const p = this.provider(providerId);
    if (!p) throw new HttpError('No such provider.', 404);
    if (!endpoint.protocols.includes(p.protocol)) throw new HttpError(`${p.label} speaks ${p.protocol}, which an agent cannot use.`);
    if (!isLocal(p.baseUrl) && !this.consent(p.id)) throw new HttpError(`Agree to send requests to ${p.label} on the Models screen first; a test sends your key there.`, 409);
    return { baseUrl: openAiBase(p.protocol, p.baseUrl), key: await this.keyOf(p.id) };
  }

  // The runtimes this bridge provides, named by their adapters, so the web app needs no runtime ids of its own.
  runtimes(): AgentRuntimeInfo[] {
    return AGENT_RUNTIMES.flatMap((id) => {
      const adapter = this.adapters.get(id);
      return adapter ? [{ id, label: adapter.descriptor.name, endpoint: RUNTIME_ENDPOINT[id] }] : [];
    });
  }

  references(): ProviderReference[] {
    return this.custom.list().flatMap((d): ProviderReference[] => {
      const use = { kind: 'agent' as const, id: d.id, label: d.label };
      if (d.providerId) return [{ use, providerId: d.providerId }];
      if (!d.baseUrl) return [];
      return [{ use, providerId: '', implicit: { origin: 'inline', protocol: d.runtime === 'claude' ? 'anthropic-compatible' : 'openai-compatible', baseUrl: d.baseUrl, keyEnv: d.keyEnv } }];
    });
  }

  // Synchronous on purpose: a session starts from it without waiting for any model list.
  // The runtime a profile id runs on, own profiles included even when their endpoint is not set yet.
  runtimeOf(id: string): string | null { return this.custom.get(id)?.runtime ?? this.resolve(id)?.runtime ?? null; }

  ownRuntimes(): string[] { return this.custom.list().map((d) => d.runtime); }

  resolve(id: string): ResolvedProfile | null {
    if (id.startsWith(LOCAL_PREFIX)) return this.adapters.has('codex') ? this.local.resolve(id) : null;
    const def = this.custom.get(id);
    if (def) {
      const endpoint = this.endpoint(def);
      // Starting without the provider's endpoint would send the session to the runtime's default service instead.
      if (endpoint === null) return null;
      const refused = this.needsConsent(def);
      const launch = def.runtime === 'acp' ? { command: def.command, args: def.args, envNames: def.envNames } : endpoint ? { baseUrl: endpoint.baseUrl, ...(endpoint.keyEnv ? { keyEnv: endpoint.keyEnv } : {}), ...(endpoint.keyProvider ? { keyProvider: endpoint.keyProvider } : {}) } : undefined;
      return { id, runtime: def.runtime, model: def.model, ...(launch ? { launch } : {}), ...(refused ? { refused } : {}) };
    }
    const cut = id.indexOf(':');
    const runtime = cut < 0 ? id : id.slice(0, cut);
    const adapter = this.adapters.get(runtime);
    if (!adapter || adapter.profileOnly || !isRuntime(runtime)) return null;
    return { id, runtime, model: cut < 0 ? null : id.slice(cut + 1) || null };
  }

  // A refused key shows on the profile until a call with it goes through.
  authFailed(id: string, failure: string | null): void {
    if (failure) this.authFailures.set(id, failure); else this.authFailures.delete(id);
  }

  authFailure(id: string): string | undefined { return this.authFailures.get(id); }

  private flagged(p: AgentProfile): AgentProfile {
    const failure = this.authFailures.get(p.id);
    return failure ? { ...p, available: false, problem: failure } : p;
  }

  async list(): Promise<AgentProfile[]> {
    const builtin = await Promise.all([...this.adapters.values()].filter((a) => !a.profileOnly && isRuntime(a.descriptor.id)).map((a) => this.builtins(a)));
    const custom = await Promise.all(this.custom.list().map((d) => this.view(d)));
    const codex = this.adapters.get('codex');
    // A model the person already added at the same address is listed once, as their own profile.
    const added = new Set(this.custom.list().flatMap((d) => { const e = this.endpoint(d); return d.runtime === 'codex' && e && d.model ? [`${e.baseUrl}|${d.model}`] : []; }));
    const local = codex ? (await this.local.list(codex.descriptor.modes, true)).filter((p) => !added.has(`${this.resolve(p.id)?.launch?.baseUrl}|${p.model}`)) : [];
    const profiles = [...builtin.flat(), ...local, ...custom].map((p) => this.flagged(p));
    this.last = { at: Date.now(), profiles };
    return profiles;
  }

  // Synchronous, for team mode: the last listing, refreshed in the background once stale. Custom profiles are always
  // the current ones; one added since that listing counts as available until it is checked, and fails at start if not.
  snapshot(): AgentProfile[] {
    if ((!this.last || Date.now() - this.last.at > this.config.agentModelsCacheMs) && !this.refreshing) {
      this.refreshing = this.list().catch(() => {}).finally(() => { this.refreshing = null; });
    }
    const seen = new Map((this.last?.profiles ?? []).map((p) => [p.id, p]));
    const builtin = this.last?.profiles.filter((p) => p.builtin) ?? [...this.adapters.values()].filter((a) => !a.profileOnly && isRuntime(a.descriptor.id)).map((a): AgentProfile => ({
      id: a.descriptor.id, label: a.descriptor.name, runtime: a.descriptor.id as AgentRuntime, model: null, local: false, service: null, description: `${a.descriptor.name} with the model it is configured to use by default.`,
      modes: a.descriptor.modes, available: !this.programProblem(a), problem: this.programProblem(a), builtin: true,
    }));
    const custom = this.custom.list().map((d): AgentProfile => {
      const held = seen.get(d.id);
      return held && held.runtime === d.runtime && held.model === d.model ? { ...held, label: d.label, description: d.description } : {
        id: d.id, label: d.label, runtime: d.runtime, model: d.model, local: this.localEndpoint(d), service: this.service(d), description: d.description,
        modes: this.adapters.get(d.runtime)?.descriptor.modes ?? [], available: this.adapters.has(d.runtime), problem: 'Not checked yet.', builtin: false,
      };
    });
    return [...builtin, ...custom];
  }

  async get(id: string): Promise<AgentProfile | null> {
    const def = this.custom.get(id);
    if (def) return this.view(def);
    return (await this.list()).find((p) => p.id === id) ?? null;
  }

  async view(def: AgentProfileDefinition): Promise<AgentProfile> {
    const adapter = this.adapters.get(def.runtime);
    const problem = adapter ? await this.problem(def) : `This bridge does not provide the ${def.runtime} runtime.`;
    return this.flagged({
      id: def.id, label: def.label, runtime: def.runtime, model: def.model, local: this.localEndpoint(def), service: this.service(def),
      description: def.description, modes: adapter?.descriptor.modes ?? [], available: problem === null, problem, builtin: false, ...this.probeOf(def),
    });
  }

  private probeOf(def: AgentProfileDefinition): { probe?: AgentProfile['probe'] } {
    const endpoint = def.runtime === 'codex' && def.model ? this.endpoint(def) : null;
    const probe = endpoint ? this.probes.get(endpoint.baseUrl, def.model!) : undefined;
    return probe ? { probe } : {};
  }

  // Where the tool test of a listed model goes: a discovered one to its own server, a Codex profile of the person's own
  // through the same checks as the setup test.
  async probeTargetFor(id: string): Promise<{ target: ProbeTarget; model: string }> {
    if (id.startsWith(LOCAL_PREFIX)) {
      const r = this.local.resolve(id);
      if (!r?.launch?.baseUrl || !r.model) throw new HttpError('No such local model.', 404);
      return { target: { baseUrl: r.launch.baseUrl, key: undefined }, model: r.model };
    }
    const def = this.custom.get(id);
    if (!def) throw new HttpError('Only a model on a server you added, or one found on this computer, can be tested.', 404);
    if (def.runtime !== 'codex' || !def.model) throw new HttpError('Only a Codex profile with a model of its own can be tested.', 409);
    if (def.providerId) return { target: await this.probeTarget(def.providerId, '', ''), model: def.model };
    if (!def.baseUrl) throw new HttpError("This profile uses the runtime's own service, which is not tested here.", 409);
    return { target: await this.probeTarget('', def.baseUrl, 'openai-compatible'), model: def.model };
  }

  private service(def: AgentProfileDefinition): string | null {
    if (def.providerId) return this.provider(def.providerId)?.label ?? null;
    return def.baseUrl ? hostOf(def.baseUrl) : null;
  }

  private localEndpoint(def: AgentProfileDefinition): boolean {
    const endpoint = this.endpoint(def);
    return !!endpoint && isLocal(endpoint.baseUrl);
  }

  private async builtins(adapter: ProviderAdapter): Promise<AgentProfile[]> {
    const { id, name, modes } = adapter.descriptor;
    const runtime = id as AgentRuntime;
    const missing = this.programProblem(adapter);
    const listed = adapter.listModels && !missing ? await this.modelsOf(adapter) : { models: [], problem: missing };
    const base = { runtime, local: false, service: null, modes, available: !missing, builtin: true };
    const aliased = listed.models.some((m) => !/\d/.test(m.id));
    return [
      { ...base, id, label: name, model: null, description: `${name} with the model it is configured to use by default.`, problem: listed.problem },
      ...listed.models.map((m) => ({ ...base, id: `${id}:${m.id}`, label: `${name} · ${m.label}`, model: m.id, description: m.description, problem: null, ...(aliased && /\d/.test(m.id) ? { older: true } : {}) })),
    ];
  }

  private programProblem(adapter: ProviderAdapter): string | null {
    return adapter.needsProgram && !adapter.executable() ? `${adapter.descriptor.name} was not found: locate it in Settings.` : null;
  }

  // Listing starts the runtime, so a list is kept until the program itself changes (another path or a newer file) or
  // the cache time passes; a failure is kept for the shorter retry time, rather than retried on every load.
  private modelsOf(adapter: ProviderAdapter): Promise<ModelList> {
    const id = adapter.descriptor.id;
    const program = programIdentity(adapter.executable());
    const held = this.models.get(id);
    if (held && held.program === program && Date.now() - held.at < (held.failed ? this.config.agentModelsRetryMs : this.config.agentModelsCacheMs)) return held.value;
    const entry = { at: Date.now(), program, failed: false, value: Promise.resolve<ModelList>({ models: [], problem: null }) };
    entry.value = adapter.listModels!().catch((e: Error) => ({ models: [], problem: `The runtime did not list its models (${e.message}).` })).then((list) => { entry.failed = !!list.problem; return list; });
    this.models.set(id, entry);
    return entry.value;
  }

  private async problem(def: AgentProfileDefinition): Promise<string | null> {
    if (def.runtime === 'acp') {
      const found = path.isAbsolute(def.command) ? fs.existsSync(def.command) : findOnPath(def.command) !== null;
      if (!found) return `The command '${def.command}' was not found${path.isAbsolute(def.command) ? '' : ' on PATH as a program that can be started without a shell'}.`;
    }
    const absent = this.programProblem(this.adapters.get(def.runtime)!);
    if (absent) return absent;
    const endpoint = this.endpoint(def);
    if (endpoint === null) return 'The provider this profile used was removed; choose another.';
    const consent = this.needsConsent(def);
    if (consent) return consent;
    const unset = missingEnv([endpoint?.keyEnv ?? '', ...def.envNames].filter(Boolean));
    if (unset.length) return `Set ${unset.join(', ')} in the environment ERZA starts with.`;
    if (def.runtime === 'codex' && endpoint) return this.probeServer(endpoint.baseUrl, def.model);
    return null;
  }

  // An OpenAI-compatible server lists what it can serve at /models; Ollama lists the models pulled.
  private async probeServer(baseUrl: string, model: string | null): Promise<string | null> {
    const url = `${baseUrl.replace(/\/+$/, '')}/models`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(this.config.agentProbeTimeoutMs) });
      if (!response.ok) return `The model server at ${baseUrl} answered ${response.status}.`;
      const body = await response.json() as { data?: { id?: unknown }[] };
      const ids = (body.data ?? []).map((m) => String(m.id ?? ''));
      // Ollama names an untagged pull with :latest and answers to the bare name as well.
      if (model && !ids.includes(model) && !ids.includes(`${model}:latest`)) return `The model server at ${baseUrl} does not offer ${model}${ids.length ? `; it offers ${ids.join(', ')}` : ''}.`;
      return null;
    } catch (e) {
      return `The model server at ${baseUrl} did not answer (${(e as Error).message}).`;
    }
  }
}
