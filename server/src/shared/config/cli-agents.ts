import os from 'node:os';
import path from 'node:path';
import { choice, flag, list, note } from './parse.ts';

export type CliSwitch = 'auto' | 'on' | 'off';

export interface CliAgentsConfig {
  geminiMode: CliSwitch;
  grokMode: CliSwitch;
  agyMode: CliSwitch;
  agyPath: string | null;
  agyModel: string | null;
  agyModels: string[];
  agySandbox: boolean;
  agySettingsFile: string;
  geminiPath: string | null;
  grokPath: string | null;
  geminiModel: string | null;
  grokModel: string | null;
  geminiModels: string[];
  grokModels: string[];
  geminiSandbox: boolean;
  grokSandbox: string;
  geminiKeyEnv: string;
  xaiKeyEnv: string;
  dockerPath: string;
  geminiApiBase: string;
  xaiApiBase: string;
}

const text = (env: NodeJS.ProcessEnv, name: string, fallback: string): string => {
  note(name, 'text', fallback);
  return env[name]?.trim() || fallback;
};

export function cliAgentsConfig(env: NodeJS.ProcessEnv): CliAgentsConfig {
  return {
    geminiMode: choice(env, 'ACC_GEMINI', ['auto', 'on', 'off'] as const, 'auto'),
    grokMode: choice(env, 'ACC_GROK', ['auto', 'on', 'off'] as const, 'auto'),
    agyMode: choice(env, 'ACC_AGY', ['auto', 'on', 'off'] as const, 'auto'),
    agyPath: env.ACC_AGY_PATH ?? null,
    agyModel: env.ACC_AGY_MODEL ?? null,
    agyModels: list(env.ACC_AGY_MODELS),
    agySandbox: flag(env, 'ACC_AGY_SANDBOX', false),
    agySettingsFile: env.ACC_AGY_SETTINGS_FILE ?? path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json'),
    geminiPath: env.ACC_GEMINI_PATH ?? null,
    grokPath: env.ACC_GROK_PATH ?? null,
    geminiModel: env.ACC_GEMINI_MODEL ?? null,
    grokModel: env.ACC_GROK_MODEL ?? null,
    geminiModels: list(env.ACC_GEMINI_MODELS),
    grokModels: list(env.ACC_GROK_MODELS),
    geminiSandbox: flag(env, 'ACC_GEMINI_SANDBOX', false),
    grokSandbox: env.ACC_GROK_SANDBOX?.trim() ?? '',
    geminiKeyEnv: text(env, 'ACC_GEMINI_KEY_ENV', 'GEMINI_API_KEY'),
    xaiKeyEnv: text(env, 'ACC_XAI_KEY_ENV', 'XAI_API_KEY'),
    dockerPath: text(env, 'ACC_DOCKER_PATH', 'docker'),
    geminiApiBase: text(env, 'ACC_GEMINI_API_BASE', 'https://generativelanguage.googleapis.com/v1beta'),
    xaiApiBase: text(env, 'ACC_XAI_API_BASE', 'https://api.x.ai/v1'),
  };
}
