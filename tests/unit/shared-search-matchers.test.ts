import { describe, expect, it } from 'vitest';
import type { LayerView, ModelCategoryView, ProviderView } from '../../contracts/api.ts';
import { matchesCard, matchesProvider } from '../../web/src/features/models/modelsSearch.ts';
import { matchesClosing, matchesLayer, matchesTest } from '../../web/src/features/permissions/permissionsSearch.ts';
import { hasWords } from '../../web/src/shared/searchWords.ts';

describe('hasWords', () => {
  it('matches everything when empty and requires every word', () => {
    expect(hasWords('Monthly budget', '')).toBe(true);
    expect(hasWords('Monthly budget', 'budget month')).toBe(true);
    expect(hasWords('Monthly budget', 'budget persona')).toBe(false);
  });
});

describe('permissions search', () => {
  const view = { layer: 'floor', summary: 'Secrets never leave', items: [{ text: 'Deleting the git folder is refused' }] } as unknown as LayerView;
  it('finds a layer by summary or item text', () => {
    expect(matchesLayer(view, 'secrets')).toBe(true);
    expect(matchesLayer(view, 'git refused')).toBe(true);
    expect(matchesLayer(view, 'zzqx')).toBe(false);
  });
  it('finds the closing block and the test box', () => {
    expect(matchesClosing({ summary: 'Asks wait', items: [{ text: 'Telegram' }] }, 'nobody telegram')).toBe(true);
    expect(matchesTest('unattended')).toBe(true);
    expect(matchesTest('zzqx')).toBe(false);
  });
});

describe('models search', () => {
  it('finds a service by label, host or model', () => {
    const p = { id: 'or', label: 'OpenRouter', protocol: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', host: 'openrouter.ai', notes: '', models: ['gpt-5-mini'], usedBy: [{ label: 'Quick assistant' }] } as unknown as ProviderView;
    expect(matchesProvider(p, 'openrouter')).toBe(true);
    expect(matchesProvider(p, 'gpt-5 mini')).toBe(true);
    expect(matchesProvider(p, 'gpt-4')).toBe(false);
    expect(matchesProvider(p, 'gpt-5-mini')).toBe(true);
    expect(matchesProvider(p, 'quick assistant')).toBe(true);
  });
  it('finds a category by plain name or chosen model', () => {
    const v = { category: 'ocr', host: null, settings: { adapter: 'ollama', providerId: 'local', model: 'glm-ocr', url: '' } } as unknown as ModelCategoryView;
    expect(matchesCard(v, 'scans')).toBe(true);
    expect(matchesCard(v, 'glm-ocr')).toBe(true);
    expect(matchesCard(v, 'recordings')).toBe(false);
  });
});
