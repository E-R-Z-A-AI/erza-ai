import { MODEL_ADAPTERS, type ModelAdapter, type ModelCategory } from '../../../../../contracts/api.ts';
import type { AdapterDef } from './adapter.ts';
import { ollama } from './ollama.ts';
import { openaiCompatible } from './openai-compatible.ts';
import { subscription } from './subscription.ts';
import { systemone } from './systemone.ts';
import { whisperCpp } from './whisper-cpp.ts';

export type { AdapterDef, ServiceOf } from './adapter.ts';

export const ADAPTERS: Record<ModelAdapter, AdapterDef> = {
  'openai-compatible': openaiCompatible,
  ollama,
  'whisper-cpp': whisperCpp,
  systemone,
  subscription,
};

export const adaptersFor = (category: ModelCategory): ModelAdapter[] => MODEL_ADAPTERS.filter((a) => ADAPTERS[a].build[category]);
