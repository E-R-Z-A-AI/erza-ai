import type { ModelCategoryView, ProviderView } from '../../../../contracts/api.ts';
import { hasWords } from '../../shared/searchWords.ts';
import { CATEGORY_TEXT } from './categoryText.ts';

const SETUP_WORDS = 'quick setup download a model pull ollama local computer install';

export const matchesCard = (view: ModelCategoryView, words: string) => {
  const t = CATEGORY_TEXT[view.category];
  const s = view.settings;
  return hasWords(`${t.plain} ${t.title} ${t.line} ${view.category} ${s.adapter ?? ''} ${s.providerId} ${s.model} ${s.url} ${view.host ?? ''}`, words);
};
export const matchesProvider = (p: ProviderView, words: string) => hasWords(`${p.id} ${p.label} ${p.protocol} ${p.baseUrl} ${p.host ?? ''} ${p.notes} ${p.models.join(' ')} ${p.usedBy.map((u) => u.label).join(' ')}`, words);
export const matchesSetup = (words: string) => hasWords(SETUP_WORDS, words);
