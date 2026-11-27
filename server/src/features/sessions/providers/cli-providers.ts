import path from 'node:path';
import type { Config } from '../../../shared/config.ts';
import { loadCatalog, vendorModels, type VendorProvider } from '../../models/index.ts';
import { agyExe, geminiExe, grokExe } from '../../../shared/cli-binary.ts';
import { dockerHealthy } from './sandbox-shell.ts';
import { agentEnvFrom } from './agent-env.ts';
import { createAgyProvider } from './agy.ts';
import { createGeminiProvider } from './gemini.ts';
import { createGrokProvider } from './grok.ts';
import type { ProviderAdapter } from './types.ts';
import { vendorModelList } from './vendor-model-list.ts';

const modelsOf = (config: Config, runtime: 'gemini' | 'grok', provider: VendorProvider) => async () => vendorModelList({
  runtime, catalog: loadCatalog(config).entries, snapshot: await vendorModels.refresh(provider, config),
  configured: runtime === 'gemini' ? config.geminiModels : config.grokModels, keyEnv: provider === 'gemini' ? config.geminiKeyEnv : config.xaiKeyEnv,
});

// Listed when switched on, or, left on auto, when the program is installed.
export function createCliProviders(config: Config): ProviderAdapter[] {
  const limits = { outputChars: config.eventOutputChars, summaryChars: config.eventSummaryChars };
  const runDir = path.join(config.dataDir, 'cli-runs');
  const agentEnv = agentEnvFrom(config);
  const out: ProviderAdapter[] = [];
  const gemini = geminiExe(config);
  if (config.geminiMode === 'on' || (config.geminiMode === 'auto' && gemini())) {
    out.push(createGeminiProvider({ agentEnv, executable: gemini, model: config.geminiModel, limits, models: modelsOf(config, 'gemini', 'gemini'), runDir, sandbox: config.geminiSandbox, dockerHealthy: () => dockerHealthy({ command: config.dockerPath, timeoutMs: config.probeTimeoutMs, cacheMs: config.toolchainCacheMs }), floor: { protectedPaths: config.protectedPaths, writeOnly: config.writeOnlyProtected, dataDir: config.dataDir, insensitive: process.platform === 'win32' } }));
  }
  const grok = grokExe(config);
  if (config.grokMode === 'on' || (config.grokMode === 'auto' && grok())) {
    out.push(createGrokProvider({ agentEnv, executable: grok, model: config.grokModel, limits, models: modelsOf(config, 'grok', 'xai'), runDir, sandbox: config.grokSandbox, protectedPaths: config.protectedPaths, writeOnly: config.writeOnlyProtected, dataDir: config.dataDir }));
  }
  const agy = agyExe(config);
  if (config.agyMode === 'on' || (config.agyMode === 'auto' && agy())) {
    out.push(createAgyProvider({ agentEnv, executable: agy, model: config.agyModel, limits, models: async () => ({ models: config.agyModels.map((id) => ({ id, label: id, description: 'From ACC_AGY_MODELS.' })), problem: config.agyModels.length ? null : 'Antigravity CLI lists its models with `agy models`; add the ones you use to ACC_AGY_MODELS.' }), sandbox: config.agySandbox, settingsFile: config.agySettingsFile }));
  }
  return out;
}
