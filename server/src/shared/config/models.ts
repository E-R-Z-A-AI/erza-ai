import path from 'node:path';
import { MODEL_ADAPTERS, MODEL_DIARIZE, type ModelDiarize, MODEL_CATEGORIES, type ModelAdapter, type ModelCategory, type ModelSettings } from '../../../../contracts/api.ts';
import { flag, choice, int, fraction, list, type ConfigContext } from './parse.ts';

export interface ModelsConfig {
  modelServices: Record<ModelCategory, ModelSettings>;
  modelMaxFileBytes: number;
  modelTimeoutMs: number;
  modelMaxConcurrent: number;
  modelCallsPerDay: number;
  modelRedactCloud: boolean;
  dataGuard: boolean;
  dataGuardMode: 'block' | 'warn';
  dataGuardSinks: string[];
  modelActivityWindowMs: number;
  modelFieldChars: number;
  modelOcrPrompt: string;
  modelChatTemperature: number;
  modelChatMaxTokens: number;
  modelChatKeepAlive: string;
  modelChatContextTokens: number;
  modelChatPrewarm: boolean;
  modelChatWarmFreshMs: number;
  ollamaPath: string | null;
  ollamaStartWaitMs: number;
  providerLimit: number;
  modelCatalogFile: string;
  modelCatalogUserFile: string;
  providerPresetsFile: string;
  modelFamiliesFile: string;
  setupRamShare: number;
  setupProbeTimeoutMs: number;
  setupGpuCommand: string;
  providerModelsCacheMs: number;
  providerModelLimit: number;
  providerProbeTimeoutMs: number;
  providerDetectTimeoutMs: number;
  modelPullIdleMs: number;
  providerKeyTimeoutMs: number;
  providerKeyCacheMs: number;
  vaultPassphrase: string | null;
  providerKeyMaxChars: number;
  providerKeyEnvPattern: RegExp;
  providerLocalHosts: string[];
  providerAnthropicVersion: string;
}


const MODEL_ACCEPTS: Record<ModelCategory, string> = {
  embeddings: '',
  transcription: 'audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,audio/ogg,audio/webm,audio/flac',
  ocr: 'image/png,image/jpeg,image/webp',
  chat: '',
  decisions: '',
};

// Per category, by convention: ACC_MODEL_<CATEGORY>_ADAPTER, _URL, _MODEL, _KEY_ENV, _DIMENSIONS, _ACCEPTS, _ENABLED, _SAMPLE, _DIARIZE (transcription), _QUERY_PREFIX (embeddings).
function modelSettings(env: NodeJS.ProcessEnv, category: ModelCategory): ModelSettings {
  const name = (field: string) => `ACC_MODEL_${category.toUpperCase()}_${field}`;
  const adapter = env[name('ADAPTER')] || null;
  if (adapter !== null && !(MODEL_ADAPTERS as readonly string[]).includes(adapter)) throw new Error(`${name('ADAPTER')} must be one of ${MODEL_ADAPTERS.join(', ')}, got '${adapter}'`);
  const diarize = env[name('DIARIZE')] || 'off';
  if (!(MODEL_DIARIZE as readonly string[]).includes(diarize)) throw new Error(`${name('DIARIZE')} must be one of ${MODEL_DIARIZE.join(', ')}, got '${diarize}'`);
  return {
    providerId: '',
    adapter: adapter as ModelAdapter | null,
    url: env[name('URL')] ?? '',
    model: env[name('MODEL')] ?? '',
    keyEnv: env[name('KEY_ENV')] ?? '',
    dimensions: env[name('DIMENSIONS')] ? int(env, name('DIMENSIONS'), 1) : null,
    accepts: (env[name('ACCEPTS')] ?? MODEL_ACCEPTS[category]).split(',').map((m) => m.trim()).filter(Boolean),
    enabled: env[name('ENABLED')] !== '0',
    sample: env[name('SAMPLE')] ?? '',
    diarize: diarize as ModelDiarize,
    // A literal \n stands for a newline, which instruction formats need and an env line cannot hold.
    queryPrefix: (env[name('QUERY_PREFIX')] ?? '').replaceAll('\\n', '\n'),
  };
}

export function modelsConfig(env: NodeJS.ProcessEnv, { dataDir }: ConfigContext): ModelsConfig {
  return {
    modelServices: Object.fromEntries(MODEL_CATEGORIES.map((c) => [c, modelSettings(env, c)])) as Record<ModelCategory, ModelSettings>,
    modelMaxFileBytes: int(env, 'ACC_MODEL_MAX_FILE_BYTES', 25_000_000),
    modelTimeoutMs: int(env, 'ACC_MODEL_TIMEOUT_MS', 120_000),
    modelMaxConcurrent: int(env, 'ACC_MODEL_MAX_CONCURRENT', 2),
    modelCallsPerDay: int(env, 'ACC_MODEL_CALLS_PER_DAY', 2_000),
    modelRedactCloud: flag(env, 'ACC_MODEL_REDACT_CLOUD', true),
    dataGuard: flag(env, 'ACC_DATA_GUARD', true),
    dataGuardMode: choice(env, 'ACC_DATA_GUARD_MODE', ['block', 'warn'] as const, 'block'),
    dataGuardSinks: list(env.ACC_DATA_GUARD_SINKS ?? 'WebFetch,WebSearch,mcp__erza-tools__browser_open,mcp__erza-tools__browser_navigate,mcp__erza-tools__browser_tabs,mcp__erza-tools__browser_type,mcp__erza-tools__browser_select,mcp__erza-tools__browser_upload,erza-tools/browser_open,erza-tools/browser_navigate,erza-tools/browser_tabs,erza-tools/browser_type,erza-tools/browser_select,erza-tools/browser_upload'),
    modelActivityWindowMs: int(env, 'ACC_MODEL_ACTIVITY_WINDOW_MS', 60_000),
    modelFieldChars: int(env, 'ACC_MODEL_FIELD_CHARS', 500),
    modelOcrPrompt: env.ACC_MODEL_OCR_PROMPT ?? 'Transcribe all text in this document as Markdown. Keep headings, lists and tables, and write each language as it appears. Reply with the Markdown only.',
    modelChatTemperature: fraction(env, 'ACC_MODEL_CHAT_TEMPERATURE', 0),
    modelChatMaxTokens: int(env, 'ACC_MODEL_CHAT_MAX_TOKENS', 1_024),
    // Ollama's keep_alive: a duration such as 30m, seconds, or a negative number for always; empty leaves Ollama's default.
    modelChatKeepAlive: env.ACC_MODEL_CHAT_KEEP_ALIVE ?? '30m',
    modelChatContextTokens: int(env, 'ACC_MODEL_CHAT_CONTEXT_TOKENS', 8_192, 0),
    modelChatPrewarm: flag(env, 'ACC_MODEL_CHAT_PREWARM', true),
    modelChatWarmFreshMs: int(env, 'ACC_MODEL_CHAT_WARM_FRESH_MS', 60_000, 0),
    ollamaPath: env.ACC_OLLAMA_PATH || null,
    ollamaStartWaitMs: int(env, 'ACC_OLLAMA_START_WAIT_MS', 20_000, 0),
    providerLimit: int(env, 'ACC_PROVIDER_LIMIT', 50),
    modelCatalogFile: env.ACC_MODEL_CATALOG_FILE ?? path.resolve(import.meta.dirname, '../../features/models/catalog.json'),
    modelCatalogUserFile: env.ACC_MODEL_CATALOG_USER_FILE ?? path.join(dataDir, 'model-catalog.json'),
    providerPresetsFile: env.ACC_PROVIDER_PRESETS_FILE ?? path.resolve(import.meta.dirname, '../../features/api-providers/presets.json'),
    modelFamiliesFile: env.ACC_MODEL_FAMILIES_FILE ?? path.resolve(import.meta.dirname, '../../features/models/families.json'),
    setupRamShare: fraction(env, 'ACC_SETUP_RAM_SHARE', 0.5),
    setupProbeTimeoutMs: int(env, 'ACC_SETUP_PROBE_TIMEOUT_MS', 3_000),
    setupGpuCommand: env.ACC_SETUP_GPU_COMMAND ?? 'nvidia-smi',
    providerModelsCacheMs: int(env, 'ACC_PROVIDER_MODELS_CACHE_MS', 600_000),
    providerModelLimit: int(env, 'ACC_PROVIDER_MODEL_LIMIT', 1_000),
    providerProbeTimeoutMs: int(env, 'ACC_PROVIDER_PROBE_TIMEOUT_MS', 10_000),
    providerDetectTimeoutMs: int(env, 'ACC_PROVIDER_DETECT_TIMEOUT_MS', 2_000),
    modelPullIdleMs: int(env, 'ACC_MODEL_PULL_IDLE_MS', 120_000),
    providerKeyTimeoutMs: int(env, 'ACC_PROVIDER_KEY_TIMEOUT_MS', 15_000),
    providerKeyCacheMs: int(env, 'ACC_PROVIDER_KEY_CACHE_MS', 600_000),
    vaultPassphrase: env.ACC_VAULT_PASSPHRASE?.trim() || null,
    providerKeyMaxChars: int(env, 'ACC_PROVIDER_KEY_MAX_CHARS', 4_000),
    providerKeyEnvPattern: (() => { try { return new RegExp(env.ACC_PROVIDER_KEY_ENV_PATTERN ?? '^[A-Z][A-Z0-9_]*_(API_KEY|TOKEN)$'); } catch { throw new Error('ACC_PROVIDER_KEY_ENV_PATTERN must be a regular expression.'); } })(),
    providerLocalHosts: list(env.ACC_PROVIDER_LOCAL_HOSTS ?? '127.0.0.1:11434,localhost:11434,localhost:1234,127.0.0.1:1234,127.0.0.1:1337,127.0.0.1:8080').map((h) => h.toLowerCase()),
    providerAnthropicVersion: env.ACC_PROVIDER_ANTHROPIC_VERSION ?? '2023-06-01',
  };
}
