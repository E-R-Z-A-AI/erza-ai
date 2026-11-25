import type { HealthResponse, SettingsMachine, SettingView } from '../../../../contracts/api.ts';
import { Bay } from '../../shared/ui.tsx';
import { TelegramApprovals } from '../approvals/index.ts';
import { BackgroundSection } from '../background/index.ts';
import { EvaluationSection } from '../knowledge/index.ts';
import type { useRestart } from '../update/index.ts';
import { UserHarnessSection } from '../user-harness/index.ts';
import { AllSettings } from './AllSettings.tsx';
import { Appearance, type Theme } from './Appearance.tsx';
import { AskLess } from './AskLess.tsx';
import { GROUPS } from './groups.ts';
import { SandboxDeadline } from './SandboxDeadline.tsx';
import { SectionAdvanced } from './SectionAdvanced.tsx';
import { SECTIONS } from './sections.ts';
import { SettingRow } from './SettingRow.tsx';
import { HealthChecks } from './HealthChecks.tsx';
import { ThisComputer } from './ThisComputer.tsx';
import type { SaveSetting } from './ValueEditor.tsx';
import { VoiceSection } from './voice/VoiceSection.tsx';

export interface SectionProps {
  settings: SettingView[]; machine: SettingsMachine; health: HealthResponse | null; save: (s: SettingView) => SaveSetting;
  theme: Theme; onTheme: (t: Theme) => void; restart: ReturnType<typeof useRestart>;
}

const groupOf = (id: string) => GROUPS.find((x) => x.id === id)!;
const rowsOf = (id: string, settings: SettingView[], save: (s: SettingView) => SaveSetting) => settings
  .filter((s) => s.plain?.group === id).sort((a, b) => (a.plain?.rank ?? 0) - (b.plain?.rank ?? 0))
  .map((s) => <SettingRow key={s.key} setting={s} onSave={save(s)} quiet={groupOf(id).quiet} />);

function Groups({ ids, settings, save }: { ids: string[]; settings: SettingView[]; save: (s: SettingView) => SaveSetting }) {
  return ids.map((id) => {
    const g = groupOf(id);
    const rows = rowsOf(id, settings, save);
    if (!rows.length) return null;
    return (
      <Bay key={id} title={g.title} sub={g.sub}>
        {rows}
        {id === 'approvals' && <AskLess />}
      </Bay>
    );
  });
}

export function SectionBody({ id, ...p }: SectionProps & { id: string }) {
  const more = <SectionAdvanced section={SECTIONS.find((s) => s.id === id)!} settings={p.settings} save={p.save} />;
  switch (id) {
    case 'general': return <><Groups ids={['new-chats', 'sessions']} settings={p.settings} save={p.save} /><Appearance theme={p.theme} onTheme={p.onTheme} />{more}</>;
    case 'agents': return <><SandboxDeadline /><Groups ids={['unattended', 'knowledge']} settings={p.settings} save={p.save} /><BackgroundSection /><EvaluationSection /><UserHarnessSection />{more}</>;
    case 'voice': return <VoiceSection settings={p.settings} save={p.save} restart={p.restart} />;
    case 'security': return <><Groups ids={['approvals']} settings={p.settings} save={p.save} /><TelegramApprovals rules={rowsOf('telegram', p.settings, p.save)} rulesSub={groupOf('telegram').sub} />{more}</>;
    case 'computer': return <><HealthChecks /><ThisComputer machine={p.machine} health={p.health} restart={p.restart} />{more}</>;
    default: return <AllSettings settings={p.settings} save={p.save} />;
  }
}
