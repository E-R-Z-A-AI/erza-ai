// Settings: every ACC_* key the config reads, with where its value comes from. Values are spelled as in .env; flags are 1 or 0.
export const SETTING_KINDS = ['int', 'number', 'flag', 'choice', 'text'] as const;
export type SettingKind = (typeof SETTING_KINDS)[number];
export type SettingSource = 'default' | 'environment' | 'saved';
export interface SettingOption { value: string; label: string; note?: string; dangerous?: boolean }
// plain: the short curated set shown first. unit and per: shown as value / per, in that unit.
export interface SettingPlain { group: string; rank: number; label: string; unit?: string; per?: number }
// value: what applies now as the environment spells it, null when unset with a built-in default. defaultValue: the built-in default.
// locked: why the app may not change it; null when it may. restart: changes apply after ERZA restarts. pending: saved, waiting for that restart.
export interface SettingView {
  key: string; kind: SettingKind; description: string; value: string | null; defaultValue: string | null; environmentValue: string | null;
  source: SettingSource; editable: boolean; locked: string | null; restart: boolean; pending: boolean; options: SettingOption[]; plain: SettingPlain | null;
  // A tunable for diagnosis or development, listed only when "Show developer settings" is on or it differs from its default.
  internal: boolean;
  // Why changing or resetting it asks for a confirm, which only the person at this computer can give; null when it does not.
  risky: string | null;
}
export interface SettingsMachine { dataDir: string; settingsFile: string; backupDir: string; backupKeep: number; isolationDir: string; version: string; node: string }
export interface SettingsResponse { settings: SettingView[]; machine: SettingsMachine }
// PUT /api/settings/:key. confirmDangerous: required (409 otherwise) for a risky change or one that makes new chats bypass permissions; given only by the paired page on this computer (403 otherwise).
export interface SettingChangeRequest { value: string; confirmDangerous?: boolean }
// DELETE /api/settings/:key takes { confirmDangerous } the same way, since the environment value may bypass permissions.
export interface SettingChangeResponse { setting: SettingView; applied: 'now' | 'restart' }
// Sent with 200 instead of a 409 when the request asked first (askFirst) and the change needs a confirm; nothing changed.
export interface SettingConfirmNeeded { needsConfirm: string }
