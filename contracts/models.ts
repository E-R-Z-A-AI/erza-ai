import type { TaskKind } from './auto.ts';
import type { RunCeiling } from './schedules.ts';

// A category is what a model service does; a new one is one entry here plus a row in the server's category table.
export const MODEL_CATEGORIES = ['embeddings', 'transcription', 'ocr', 'chat', 'decisions'] as const;
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];
export const MODEL_ADAPTERS = ['openai-compatible', 'ollama', 'whisper-cpp', 'systemone', 'subscription'] as const;
export type ModelAdapter = (typeof MODEL_ADAPTERS)[number];
// A signed-in program on this computer answering as a text completion; its url is cli://<runtime>.
export const SUBSCRIPTION_RUNTIMES = ['claude', 'codex'] as const;
export type SubscriptionRuntime = (typeof SUBSCRIPTION_RUNTIMES)[number];
export const MODEL_DIARIZE = ['off', 'openai-diarized-json', 'whisper-cpp'] as const;
export type ModelDiarize = (typeof MODEL_DIARIZE)[number];
// providerId: a registry provider that supplies adapter, url and key; empty means those fields are set here or in the environment.
// keyEnv: the name of the environment variable holding the key; the key itself is never stored. sample: a file of your own the test may send.
export interface ModelSettings { providerId: string; adapter: ModelAdapter | null; url: string; model: string; keyEnv: string; dimensions: number | null; accepts: string[]; enabled: boolean; sample: string; diarize: ModelDiarize; queryPrefix: string }
export type ModelHealthState = 'ok' | 'failed' | 'not-tested';
export interface ModelHealth { state: ModelHealthState; at: string | null; detail: string }
export interface ModelUsage { calls: number; failures: number; bytesSent: number; limit: number }
// ready: built and usable now. problem: why not, in plain words. saved: fields set here that override the environment.
export interface ModelCategoryView {
  category: ModelCategory; adapters: ModelAdapter[]; protocols: ProviderProtocol[]; settings: ModelSettings; saved: (keyof ModelSettings)[];
  cloud: boolean; host: string | null; sends: string; consent: string | null; keyPresent: boolean;
  ready: boolean; problem: string | null; health: ModelHealth; usage: ModelUsage;
  // Models the providers list that cannot do this job (an embedding model offered for chat), left out of the switch list.
  avoid: string[];
  // The signed-in programs this category can use as its model, installed here now.
  subscriptions: { runtime: SubscriptionRuntime; label: string }[];
}
export const PROVIDER_PROTOCOLS = ['openai-compatible', 'ollama', 'whisper-cpp', 'anthropic-compatible', 'systemone'] as const;
export type ProviderProtocol = (typeof PROVIDER_PROTOCOLS)[number];
// stored: kept on this PC encrypted for the current Windows user; it is never sent back by any API.
export type ProviderKey = { kind: 'none' } | { kind: 'env'; name: string } | { kind: 'stored' };
export interface ProviderDefinition { id: string; label: string; protocol: ProviderProtocol; baseUrl: string; key: ProviderKey; notes: string; createdAt: string }
export interface ProviderUse { kind: 'category' | 'agent'; id: string; label: string }
export type ProviderKeyState = 'none' | 'env-set' | 'env-missing' | 'stored';
// implicit: not in the registry but read from ACC_MODEL_* ('environment') or a field typed on a category or profile ('inline'); shown, not edited here.
export interface ProviderView extends ProviderDefinition {
  implicit: 'environment' | 'inline' | null; local: boolean; host: string | null; consentAt: string | null;
  keyState: ProviderKeyState; health: ModelHealth; models: string[]; usedBy: ProviderUse[];
}
// keyEnv: a suggested variable name, offered as a default; docs: the provider's page the base URL was checked against.
// For a server on this computer: start, the command that starts it; install and library, where to get it and its models.
// keyPage: where the provider issues a key. local: its address is this computer.
export interface ProviderPreset { id: string; label: string; protocol: ProviderProtocol; baseUrl: string; docs: string; keyEnv: string; start: string; install: string; library: string; keyPage: string; local: boolean }
// A model server on this computer, from the registry or a preset's usual address. bytes and tools: null when it does not say.
export interface LocalModel { id: string; bytes: number | null; tools: boolean | null; chat: boolean }
export interface LocalServer { label: string; protocol: ProviderProtocol; baseUrl: string; providerId: string | null; preset: ProviderPreset | null; running: boolean; problem: string | null; models: LocalModel[] }
export interface LocalServersResponse { servers: LocalServer[] }
// One model download at a time, through Ollama's own pull; total grows as the server names more parts.
export type ModelPullState = 'running' | 'done' | 'failed' | 'cancelled';
export interface ModelPull { providerId: string; name: string; state: ModelPullState; phase: string; completed: number; total: number; error: string | null; startedAt: string }
export interface ModelPullResponse { pull: ModelPull | null }
export interface ProvidersResponse { providers: ProviderView[]; presets: ProviderPreset[]; storedKeys: boolean }
export interface ProviderModelsResponse { models: string[]; at: string | null; problem: string | null }
export const ERZA_EFFORTS = ['light', 'standard', 'deep'] as const;
export type ErzaEffort = (typeof ERZA_EFFORTS)[number];
// A null cap is no cap.
export interface EffortProfile { id: string; purpose: string; effort: ErzaEffort; maxTurns: number | null; budgetUsd: number | null; wallClockMs: number | null }
// level: what the runtime was sent, null when the model lists none. caps: the profile's limits, kept for later turns.
export interface SessionEffort { requested: ErzaEffort; profileId?: string; level: string | null; mapped: boolean; note: string; caps?: RunCeiling }
export const CATALOG_RUNTIMES = ['api', 'claude', 'codex', 'gemini', 'agy', 'grok', 'acp'] as const;
export type CatalogRuntime = (typeof CATALOG_RUNTIMES)[number];
// A null field is unknown, never zero or false. price: per million tokens; effort: the provider's own words.
export interface CatalogPrice { inPerM: number | null; outPerM: number | null; checkedAt: string | null }
export interface CatalogEntry {
  id: string; provider: string; runtimes: CatalogRuntime[]; contextTokens: number | null; toolCalling: boolean | null; vision: boolean | null;
  caching: boolean | null; effort: string[] | null; price: CatalogPrice | null; local: boolean | null; minVramGb: number | null;
  tier: string | null; kinds: TaskKind[] | null;
  // Short names a runtime reports instead of the id (Claude Code's opus); each resolves to this, the current entry.
  aliases?: string[] | null;
  source: string; checkedAt: string | null;
}
export interface CatalogResponse { entries: CatalogEntry[]; problem: string | null }
export interface ModelsResponse { categories: ModelCategoryView[]; limits: { maxFileBytes: number; timeoutMs: number; maxConcurrent: number; callsPerDay: number } }

export interface SetupMachine { ramGb: number; cpus: number; gpu: { name: string; vramGb: number } | null; unifiedMemory: boolean; platform: string }
export interface SetupAnswers { where: 'local' | 'cloud'; arabic: boolean }
// provider.id null: a server on this computer ERZA has not added yet; Apply adds it first.
export interface SetupChoice { provider: { id: string | null; label: string; protocol: ProviderProtocol; baseUrl: string }; model: string; dimensions: number | null; local: boolean; host: string | null }
export interface SetupDownload { providerId: string; name: string; sizeGb: number }
export interface SetupCurrent { providerId: string; label: string; model: string; ready: boolean }
// keep: the choice is what is set already. note: the reason in one line, or why there is nothing to recommend.
export interface SetupItem { category: ModelCategory; current: SetupCurrent | null; keep: boolean; choice: SetupChoice | null; download: SetupDownload | null; note: string }
export interface SetupSource { label: string; protocol: ProviderProtocol; local: boolean; running: boolean; models: number; note: string }
export interface SetupResponse { machine: SetupMachine; answers: SetupAnswers; sources: SetupSource[]; items: SetupItem[] }
