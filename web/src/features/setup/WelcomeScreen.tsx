import { Check } from 'lucide-react';
import { useId } from 'react';
import type { SetupLanguage } from '../../../../contracts/api.ts';
import type { SetupWords } from './words.ts';

const NAMES: Record<SetupLanguage, string> = { ar: 'العربية', en: 'English' };

export function WelcomeScreen({ w, language, onLanguage }: { w: SetupWords; language: SetupLanguage; onLanguage: (l: SetupLanguage) => void }) {
  const name = useId();
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <p className="max-w-[48ch] text-[17px] leading-relaxed text-ink">{w.welcome.line}</p>
        <p className="max-w-[60ch] text-body text-muted">{w.welcome.intro}</p>
      </div>
      <fieldset className="min-w-0 border-0 p-0">
        <legend className="mb-3 p-0 text-note font-medium text-muted">{w.welcome.language}</legend>
        <div className="grid max-w-md grid-cols-2 gap-2.5">
          {(['ar', 'en'] as const).map((l) => (
            <label key={l} lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}
              className="relative flex h-14 cursor-pointer items-center justify-between gap-2 rounded-2xl border border-rule bg-bubble px-4 text-item font-medium text-ink transition-colors duration-(--dur-hover) hover:bg-bubble-hi has-checked:border-live has-checked:bg-live-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus)">
              <input type="radio" name={name} value={l} checked={language === l} onChange={() => onLanguage(l)} className="absolute inset-0 size-full cursor-pointer appearance-none rounded-2xl opacity-0" />
              {NAMES[l]}
              {language === l && <Check aria-hidden className="size-4 text-live" strokeWidth={2.5} />}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
