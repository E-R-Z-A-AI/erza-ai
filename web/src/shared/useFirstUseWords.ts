import type { SetupLanguage, SetupStateResponse } from '../../../contracts/api.ts';
import { firstUseWords, type FirstUseWords } from './firstUseWords.ts';
import { useResource } from './useResource.ts';

export function useFirstUseWords(): { w: FirstUseWords; language: SetupLanguage; dir: 'ltr' | 'rtl' } {
  const language = useResource<SetupStateResponse>('/api/setup?only=state').data?.state.language ?? (navigator.language.startsWith('ar') ? 'ar' : 'en');
  return { w: firstUseWords(language), language, dir: language === 'ar' ? 'rtl' : 'ltr' };
}
