import type { Config } from '../../../shared/config.ts';
import type { ModelServices } from '../../models/index.ts';
import type { SpeechModels } from './setup.ts';

export function speechModels(config: Config, models: Pick<ModelServices, 'status' | 'settings'>): SpeechModels {
  return {
    free: () => { const s = models.status('transcription').settings; return s.enabled && !s.adapter && !s.url && !s.providerId; },
    point: (url) => {
      Object.assign(config.modelServices.transcription, { adapter: 'whisper-cpp', url });
      models.settings.save('transcription', {});
    },
  };
}
