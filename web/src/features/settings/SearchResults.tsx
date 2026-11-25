import type { SettingView } from '../../../../contracts/api.ts';
import { Bay } from '../../shared/ui.tsx';
import { useDeveloperSettings } from './useDeveloperSettings.ts';
import { SettingLine, matches } from './SettingLine.tsx';
import { homeOf, sectionHref } from './sections.ts';
import type { SaveSetting } from './ValueEditor.tsx';

export function SearchResults({ settings, words, save }: { settings: SettingView[]; words: string; save: (s: SettingView) => SaveSetting }) {
  const found = settings.filter((s) => matches(s, words));
  const [developer, setDeveloper] = useDeveloperSettings();
  return (
    <Bay title="Search results" count={found.length} empty="No setting matches. Try fewer words." sub="Change a result here, or open the section it belongs to.">
      {found.map((s) => {
        const home = homeOf(s);
        return (
          <div key={s.key}>
            <SettingLine setting={s} onSave={save(s)} />
            {s.internal && !developer
              ? <p className="px-4 pb-3 text-meta text-muted">Developer setting: listed in {home.label} once developer settings are shown. <button type="button" className="text-accent underline" onClick={() => setDeveloper(true)}>Show developer settings</button></p>
              : <a href={sectionHref(home.id)} className="block px-4 pb-3 text-meta">Open {home.label}</a>}
          </div>
        );
      })}
    </Bay>
  );
}
