import type { SettingView } from '../../../../contracts/api.ts';

// An internal setting changed from its default, or a risky one, stays listed, so neither is ever out of sight.
export const listed = (settings: SettingView[], developer: boolean): SettingView[] =>
  developer ? settings : settings.filter((s) => !s.internal || s.source !== 'default' || s.risky);
