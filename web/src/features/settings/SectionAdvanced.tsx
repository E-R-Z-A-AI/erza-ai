import type { SettingView } from '../../../../contracts/api.ts';
import { listed } from './developer.ts';
import { useDeveloperSettings } from './useDeveloperSettings.ts';
import { SettingLine } from './SettingLine.tsx';
import type { Section } from './sections.ts';
import type { SaveSetting } from './ValueEditor.tsx';

export function SectionAdvanced({ section, settings, save }: { section: Section; settings: SettingView[]; save: (s: SettingView) => SaveSetting }) {
  const [developer] = useDeveloperSettings();
  const rows = section.match ? listed(settings, developer).filter((s) => !s.plain && section.match!.test(s.key)) : [];
  if (!rows.length) return null;
  return (
    <details className="surface rounded-panel shadow-card">
      <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-heading font-semibold text-ink">
        Advanced<span className="text-body font-normal text-faint">{rows.length}</span>
      </summary>
      <div className="divide-y divide-rule border-t border-rule">
        {rows.map((s) => <SettingLine key={s.key} setting={s} onSave={save(s)} />)}
      </div>
    </details>
  );
}
